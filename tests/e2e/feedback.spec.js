import {expect, imageUrl, test} from './extension.js';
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
        searchCount: 5,
        firstSearchAt: Date.now() - 8 * day,
        firstSearchDay: '2026-11-1',
        usedOnMultipleDays: true,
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

test('each score opens the expected destination and ends the invitation', async ({
  extension
}) => {
  await extension.worker.evaluate(() => {
    globalThis.feedbackCreatedUrls = [];
    chrome.tabs.onCreated.addListener(tab =>
      globalThis.feedbackCreatedUrls.push(tab.pendingUrl || tab.url)
    );
  });
  for (const score of [1, 2, 3, 4, 5]) {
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
    // Store pages bypass Playwright's HTTP fixtures. Check Chrome's requested
    // navigation URL so this test also works with the fixture's offline DNS.
    await expect
      .poll(() =>
        extension.worker.evaluate(() => globalThis.feedbackCreatedUrls.at(-1))
      )
      .toBe(score < 4 ? feedbackUrl : reviewUrl);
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
});

test('a visible invitation keeps search focus and dismissal preserves the cooldown across restart', async ({
  extension
}, testInfo) => {
  await seedEligible(extension);
  const panel = await extension.openPanel({width: 290, height: 680});
  await expect(panel.locator('.feedback-card')).toBeVisible();
  await expect(
    panel.getByRole('button', {name: 'Choose file', exact: true})
  ).toBeFocused();
  await panel.screenshot({path: testInfo.outputPath('feedback-light.png')});
  await panel.getByRole('button', {name: 'Dismiss rating prompt'}).click();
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

  await seedEligible(extension, {
    impressionCount: 1,
    lastPromptAt: Date.now() - 31 * day
  });
  await extension.worker.evaluate(() =>
    chrome.storage.local.set({appTheme: 'dark'})
  );
  await panel.reload();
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

test('offscreen prompts wait for visibility before spending an impression', async ({
  extension
}) => {
  await seedEligible(extension);
  const panel = await extension.openPanel({width: 290, height: 200});
  await expect(panel.locator('.feedback-card')).toBeAttached();
  // Allow the intersection callback to run while only part of the card fits.
  await panel.evaluate(
    () =>
      new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      )
  );
  expect(
    (await extension.readOptions(feedbackStorageKey))[feedbackStorageKey]
      .impressionCount
  ).toBe(0);
  await panel.locator('.feedback-card').scrollIntoViewIfNeeded();
  await expect(panel.locator('.feedback-card')).toBeVisible();
  await expect
    .poll(
      async () =>
        (await extension.readOptions(feedbackStorageKey))[feedbackStorageKey]
          .impressionCount
    )
    .toBe(1);
});

test('a real search records one attempt for all selected engines', async ({
  extension
}) => {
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
          ?.searchCount
    )
    .toBe(1);
  await expect(
    panel.getByRole('link', {name: 'Send private feedback'})
  ).toBeVisible();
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

test('a slow rating shows progress and the same star retries a failed opening', async ({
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
    panel.getByText('Couldn’t open the page. Select a star to try again.', {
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
