import {expect, imageUrl, observeUmami, test} from './extension.js';
import {
  feedbackStorageKey,
  feedbackUrl,
  reviewUrl
} from '../../src/utils/feedback.js';

const day = 24 * 60 * 60 * 1000;

async function seedEligible(extension, overrides = {}) {
  await extension.worker.evaluate(
    ({key, state}) => chrome.storage.local.set({[key]: state}),
    {
      key: feedbackStorageKey,
      state: {
        successfulSearches: 3,
        submissionIds: [],
        impressionCount: 0,
        lastPromptAt: 0,
        dismissed: false,
        ...overrides
      }
    }
  );
}

test('feedback is reachable from first use and Settings has both destinations', async ({
  extension
}) => {
  const panel = await extension.openPanel();
  await expect(panel.locator('.feedback-card')).toHaveCount(0);
  await expect(
    panel.getByRole('link', {name: 'Send private feedback'})
  ).toHaveAttribute('href', feedbackUrl);
  const settings = await extension.context.newPage();
  await settings.goto(extension.url('options'));
  await expect(
    settings.getByRole('link', {name: 'Send private feedback'})
  ).toHaveAttribute('href', feedbackUrl);
  await expect(
    settings.getByRole('link', {
      name: 'Write a Chrome Web Store review',
      exact: true
    })
  ).toHaveAttribute('href', reviewUrl);
});

test('preview stars open the right page and send only preview events while preserving the draft and reminders', async ({extension}) => {
  const ratings = await observeUmami(extension);
  await seedEligible(extension, {dismissed: true, impressionCount: 1, lastPromptAt: Date.now()});
  const saved = await extension.readOptions(feedbackStorageKey);
  const panel = await extension.openPanel();
  const draft = panel.getByRole('textbox', {name: 'Image link'});
  await draft.fill(imageUrl);
  const dialog = panel.getByRole('dialog', {name: 'Rate this extension'});
  const pages = extension.context.pages().length;
  const openedUrls = await observeRatingTabs(extension);
  for (const [action, url] of [
    ['4 stars', reviewUrl], ['Dismiss rating prompt'], ['3 stars', feedbackUrl],
    ['Escape'], ['1 star', feedbackUrl], ['2 stars', feedbackUrl], ['5 stars', reviewUrl]
  ]) {
    await panel.evaluate(() => window.previewRating());
    await expect(dialog.getByRole('button', {name: /stars?$/})).toHaveCount(5);
    const newTab = url && extension.context.waitForEvent('page');
    if (action === 'Escape') await panel.keyboard.press('Escape');
    else await dialog.getByRole('button', {name: action, exact: true}).click();
    await expect(dialog).toHaveCount(0);
    if (newTab) {
      const destination = await newTab;
      await expect.poll(openedUrls).toBe(url);
      await destination.close();
    }
    await expect(draft).toHaveValue(imageUrl);
    expect(await extension.readOptions(feedbackStorageKey)).toEqual(saved);
  }
  expect(extension.context.pages()).toHaveLength(pages);
  await expect.poll(() => ratings.map(request => request.postDataJSON().payload)).toEqual(
    [4, 3, 1, 2, 5].map(score => expect.objectContaining({
      name: 'rist_extension_rating_preview',
      url: '/extension/rating',
      data: {score, language: expect.any(String), version: expect.any(String)}
    }))
  );
});

// Read the requested URL from Chrome, including Web Store tabs in the offline test profile.
async function observeRatingTabs(extension) {
  await extension.worker.evaluate(() => {
    chrome.tabs.onCreated.addListener(tab => { globalThis.lastRatingTabUrl = tab.pendingUrl || tab.url; });
  });
  return () => extension.worker.evaluate(() => globalThis.lastRatingTabUrl);
}

test('each score opens the expected destination, ends the invitation and sends its rating', async ({
  extension
}) => {
  const ratings = await observeUmami(extension);
  const openedUrls = await observeRatingTabs(extension);
  const scores = [1, 2, 3, 4, 5];
  for (const score of scores) {
    await seedEligible(extension);
    const panel = await extension.openPanel();
    await expect(panel.locator('.feedback-card')).toBeVisible();
    const star = panel.getByRole('button', {
      name: score === 1 ? '1 star' : `${score} stars`,
      exact: true
    });
    await expect(star).not.toHaveAttribute('title');
    await expect(star).not.toHaveAttribute('aria-describedby');
    const newTab = extension.context.waitForEvent('page');
    await star.focus();
    await star.press('Enter');
    const destination = await newTab;
    await expect.poll(openedUrls).toBe(score < 4 ? feedbackUrl : reviewUrl);
    await expect(panel.locator('.feedback-card')).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await extension.readOptions(feedbackStorageKey))[feedbackStorageKey]
            .dismissed
      )
      .toBe(true);
    await destination.close();
    await panel.close();
  }
  await expect.poll(() => ratings.map(request => request.postDataJSON().payload)).toEqual(
    scores.map(score => expect.objectContaining({
      name: 'rist_extension_rating',
      url: '/extension/rating',
      data: {score, language: expect.any(String), version: expect.any(String)}
    }))
  );
  await extension.restart();
  const reopened = await extension.openPanel();
  expect((await extension.readOptions(feedbackStorageKey))[feedbackStorageKey].dismissed).toBe(true);
  await expect(reopened.getByRole('dialog')).toHaveCount(0);
});

test('a modal invitation blocks the panel and dismissal preserves the cooldown across restart', async ({
  extension
}, testInfo) => {
  await seedEligible(extension);
  const panel = await extension.openPanel({width: 290, height: 680});
  await expect(panel.locator('.feedback-card')).toBeVisible();
  const dialog = panel.getByRole('dialog', {name: 'Rate this extension'});
  const close = dialog.getByRole('button', {name: 'Dismiss rating prompt'});
  await expect(dialog.getByRole('heading', {name: 'Rate this extension'})).toBeFocused();
  await expect(close).not.toBeFocused();
  await expect(dialog.locator('.feedback-star.is-highlighted')).toHaveCount(0);
  await panel.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  const chooseFile = panel.locator('.source-shortcuts button').first();
  expect(await chooseFile.evaluate(button => {
    const {x, y, width, height} = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(false);
  await panel.mouse.click(3, 3);
  await expect(dialog).toBeVisible();
  await panel.locator('#sidebar-image-url').evaluate(node => node.focus());
  expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
  await dialog.evaluate(node => {
    const data = new DataTransfer();
    data.setData('text/plain', 'https://images.example.test/pasted.png');
    node.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, clipboardData: data}));
    node.dispatchEvent(new DragEvent('drop', {bubbles: true, dataTransfer: data}));
  });
  await expect(dialog).toBeVisible();
  await expect(panel.locator('#sidebar-image-url')).toHaveValue('');
  await panel.screenshot({path: testInfo.outputPath('feedback-light.png')});
  await panel.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await close.press('Enter');
  await expect(panel.locator('.feedback-card')).toHaveCount(0);
  const state = (await extension.readOptions(feedbackStorageKey))[
    feedbackStorageKey
  ];
  expect(state.dismissed).toBe(false);
  expect(state.impressionCount).toBe(1);
  expect(state.lastPromptAt).toBeGreaterThan(0);
  await extension.restart();
  const reopened = await extension.openPanel();
  await expect(reopened.locator('.feedback-card')).toHaveCount(0);
  await expect(
    reopened.getByRole('link', {name: 'Send private feedback'})
  ).toBeVisible();
});

test('cooldown survives reopening and a second invitation works in dark mode', async ({
  extension
}, testInfo) => {
  await seedEligible(extension);
  const panel = await extension.openPanel();
  await expect(panel.locator('.feedback-card')).toBeVisible();
  await panel.getByRole('button', {name: 'Dismiss rating prompt'}).click();
  await expect(panel.locator('.feedback-card')).toHaveCount(0);
  await panel.reload();
  await expect(
    panel.getByRole('link', {name: 'Send private feedback'})
  ).toBeVisible();
  await expect(panel.locator('.feedback-card')).toHaveCount(0);

  await extension.worker.evaluate(() => chrome.storage.local.set({appTheme: 'dark'}));
  await panel.reload();
  await seedEligible(extension, {
    impressionCount: 1,
    successfulSearches: 5,
    lastPromptAt: Date.now() - 7 * day
  });
  await expect(panel.locator('.feedback-card')).toBeVisible();
  await panel.screenshot({path: testInfo.outputPath('feedback-dark.png')});
  await expect
    .poll(
      async () =>
        (await extension.readOptions(feedbackStorageKey))[feedbackStorageKey]
          .impressionCount
    )
    .toBe(2);
  await panel.reload();
  await expect(
    panel.getByRole('link', {name: 'Send private feedback'})
  ).toBeVisible();
  await expect(panel.locator('.feedback-card')).toHaveCount(0);
});

test('a short panel shows all rating choices and Close without scrolling the search UI', async ({extension}) => {
  await seedEligible(extension);
  const panel = await extension.openPanel({width: 290, height: 200});
  const dialog = panel.getByRole('dialog');
  await expect(dialog.getByRole('button', {name: '5 stars'})).toBeInViewport();
  await expect(dialog.getByRole('button', {name: 'Dismiss rating prompt'})).toBeInViewport();
  await panel.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('a third successful multi-engine search unlocks the prompt between searches', async ({
  extension
}) => {
  await seedEligible(extension, {successfulSearches: 2});
  const source = await extension.context.newPage();
  await source.goto('https://images.example.test/');
  const panel = await extension.openPanel();
  await panel.getByRole('textbox', {name: 'Image link'}).fill(imageUrl);
  await panel.getByRole('button', {name: 'Preview image'}).click();
  await panel.getByRole('button', {name: 'Search by image', exact: true}).click();
  await expect(panel.getByText(/Opened \d+ search tabs/)).toBeVisible();
  await expect
    .poll(
      async () =>
        (await extension.readOptions(feedbackStorageKey))[feedbackStorageKey]
          ?.successfulSearches
    )
    .toBe(3);
  await expect(panel.getByRole('dialog')).toHaveCount(0);
  await panel.getByRole('button', {name: 'New search', exact: true}).click();
  await expect(panel.getByRole('dialog', {name: 'Rate this extension'})).toBeVisible();
});

test('a search error has one feedback action and reporting preserves the selected image', async ({
  extension
}, testInfo) => {
  await extension.context.addInitScript(() => {
    if (!globalThis.chrome?.runtime?.sendMessage) return;
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (...args) => {
      if (args[0]?.id === 'panelSearchSubmit') {
        const result = {
          accepted: false,
          openedCount: 0,
          failed: ['bing'],
          unsupported: []
        };
        const callback = args.at(-1);
        if (typeof callback === 'function') callback(result);
        return Promise.resolve(result);
      }
      return send(...args);
    };
  });
  const panel = await extension.openPanel();
  await panel.getByRole('textbox', {name: 'Image link'}).fill(imageUrl);
  await panel.getByRole('button', {name: 'Preview image'}).click();
  await panel.getByRole('button', {name: 'Search by image', exact: true}).click();
  const report = panel.getByRole('link', {
    name: 'Report a problem',
    exact: true
  });
  await expect(report).toHaveAttribute('href', feedbackUrl);
  await expect(
    panel.getByRole('link', {name: 'Send private feedback', exact: true})
  ).toHaveCount(0);
  await expect(panel.locator('.feedback-card')).toHaveCount(0);
  await expect(panel.locator('.search-feedback.is-error')).toContainText(
    'Bing'
  );
  await panel.screenshot({
    path: testInfo.outputPath('feedback-search-error.png')
  });
  const opened = extension.context.waitForEvent('page');
  await report.click();
  const destination = await opened;
  await expect.poll(() => destination.url()).toBe(feedbackUrl);
  await expect(panel.locator('.url-preview-image')).toHaveAttribute(
    'src',
    imageUrl
  );
  await expect(report).toBeVisible();
  await destination.close();
  await panel.getByRole('button', {name: 'New search', exact: true}).click();
  await expect(
    panel.getByRole('link', {name: 'Send private feedback', exact: true})
  ).toBeVisible();
  await expect(report).toHaveCount(0);
});

test('rating navigation keeps tabs closed and dismissal restores the preferred search control', async ({
  extension
}) => {
  for (const searchModeAction of ['browse', 'url']) {
    await seedEligible(extension);
    await extension.worker.evaluate(
      mode => chrome.storage.local.set({searchModeAction: mode}),
      searchModeAction
    );
    const panel = await extension.openPanel();
    await expect(panel.locator('.feedback-card')).toBeVisible();
    const tabCount = extension.context.pages().length;
    await panel.getByRole('button', {name: '3 stars', exact: true}).focus();
    await panel.keyboard.press('End');
    await expect(
      panel.getByRole('button', {name: '5 stars', exact: true})
    ).toBeFocused();
    await panel.keyboard.press('ArrowLeft');
    await expect(
      panel.getByRole('button', {name: '4 stars', exact: true})
    ).toBeFocused();
    await expect(panel.locator('.feedback-star.is-highlighted')).toHaveCount(4);
    await panel.keyboard.press('Home');
    await panel.keyboard.press('ArrowLeft');
    await expect(
      panel.getByRole('button', {name: '1 star', exact: true})
    ).toBeFocused();
    expect(extension.context.pages()).toHaveLength(tabCount);
    await panel.keyboard.press('Escape');
    await expect(panel.locator('.feedback-card')).toHaveCount(0);
    const preferred =
      searchModeAction === 'url'
        ? panel.getByRole('textbox', {name: 'Image link'})
        : panel.getByRole('button', {name: 'Choose file', exact: true});
    await expect(preferred).toBeFocused();
    await panel.close();
  }
});

test('a rating still retires the prompt if Chrome cannot open the destination', async ({extension}) => {
  await seedEligible(extension);
  const panel = await extension.openPanel();
  await extension.worker.evaluate(() => {
    chrome.tabs.create = () => { throw new Error('Cannot create tab'); };
  });
  await panel.getByRole('button', {name: '4 stars', exact: true}).click();
  await expect(panel.getByRole('dialog')).toHaveCount(0);
  const link = panel.getByRole('link', {name: 'Write a Chrome Web Store review'});
  await expect(link).toHaveAttribute('href', reviewUrl);
  await expect(link).toBeFocused();
  expect((await extension.readOptions(feedbackStorageKey))[feedbackStorageKey].dismissed).toBe(true);
});

test('a slow rating shows progress and a failed save can be retried', async ({
  extension
}) => {
  await extension.context.addInitScript(() => {
    if (!globalThis.chrome?.runtime?.sendMessage) return;
    window.feedbackRequests = [];
    window.holdFeedback = true;
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (...args) => {
      if (args[0]?.id === 'feedbackRate') {
        window.feedbackRequests.push(args[0].score);
        if (window.holdFeedback) {
          return new Promise(resolve => {
            window.releaseFeedback = () => {
              const callback = args.at(-1);
              if (typeof callback === 'function') callback(false);
              resolve(false);
            };
          });
        }
      }
      return send(...args);
    };
  });
  await seedEligible(extension);
  const panel = await extension.openPanel();
  const card = panel.locator('.feedback-card');
  await expect(card).toBeVisible();
  const height = (await card.boundingBox()).height;
  await panel.getByRole('button', {name: '3 stars', exact: true}).click();
  await panel.mouse.move(0, 0);
  const opening = panel.getByRole('status').filter({hasText: 'Opening…'});
  await expect(opening).toHaveText('Opening…');
  await expect(panel.locator('.feedback-spinner')).toBeVisible();
  expect(
    await opening.evaluate(node => node.closest('[aria-busy="true"]') === null)
  ).toBe(true);
  await expect(panel.locator('.feedback-stars')).toHaveAttribute(
    'aria-busy',
    'true'
  );
  await expect(panel.locator('.feedback-star:disabled')).toHaveCount(5);
  await expect(panel.locator('.feedback-star.is-highlighted')).toHaveCount(3);
  expect((await card.boundingBox()).height).toBe(height);
  expect(await panel.evaluate(() => window.feedbackRequests)).toEqual([3]);

  await panel.evaluate(() => window.releaseFeedback());
  await expect(
    panel.getByText('Couldn’t save your choice. Try again.', {
      exact: true
    })
  ).toBeVisible();
  await expect(
    panel.getByRole('button', {name: '3 stars', exact: true})
  ).toBeFocused();
  await panel.evaluate(() => (window.holdFeedback = false));
  const opened = extension.context.waitForEvent('page');
  await panel.getByRole('button', {name: '3 stars', exact: true}).click();
  const destination = await opened;
  await expect.poll(() => destination.url()).toBe(feedbackUrl);
  await expect(card).toHaveCount(0);
  expect(await panel.evaluate(() => window.feedbackRequests)).toEqual([3, 3]);
  await destination.close();
});
