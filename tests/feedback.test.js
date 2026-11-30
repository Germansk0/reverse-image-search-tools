import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {
  createFeedbackController,
  feedbackStorageKey,
  feedbackUrl,
  reviewUrl
} from '../src/utils/feedback.js';

const day = 24 * 60 * 60 * 1000;

function fixture() {
  let timestamp = new Date(2026, 10, 1, 12).getTime();
  const data = {};
  const opened = [];
  const storage = {
    async get(key) {
      return structuredClone({[key]: data[key]});
    },
    async set(values) {
      Object.assign(data, structuredClone(values));
    }
  };
  const options = {
    storage,
    now: () => timestamp,
    openTab: async properties => opened.push(properties)
  };
  return {
    data,
    opened,
    options,
    controller: createFeedbackController(options),
    advance(days) {
      timestamp += days * day;
    }
  };
}

async function qualify(setup) {
  await setup.controller.recordSearch('first');
  setup.advance(7);
  for (let index = 0; index < 4; index++)
    await setup.controller.recordSearch(`search-${index}`);
}

test('requires five distinct submissions, two dates, and seven elapsed days', async () => {
  const setup = fixture();
  for (let index = 0; index < 5; index++)
    await setup.controller.recordSearch(`search-${index}`);
  assert.equal(await setup.controller.status(), false);
  setup.advance(1);
  await setup.controller.recordSearch('new-day');
  assert.equal(await setup.controller.status(), false);
  setup.advance(6);
  assert.equal(await setup.controller.status(), true);
});

test('duplicate submissions cannot inflate the count, including after a worker restart', async () => {
  const setup = fixture();
  await setup.controller.recordSearch('same-submission');
  setup.advance(7);
  const restarted = createFeedbackController(setup.options);
  await Promise.all(
    Array.from({length: 6}, () => restarted.recordSearch('same-submission'))
  );
  assert.equal(setup.data[feedbackStorageKey].searchCount, 1);
  assert.equal(await restarted.status(), false);
});

test('simultaneous panels share a two-impression limit and a thirty-day cooldown', async () => {
  const setup = fixture();
  await qualify(setup);
  assert.deepEqual(
    await Promise.all([setup.controller.claim(), setup.controller.claim()]),
    [true, false]
  );
  setup.advance(29);
  assert.equal(await setup.controller.claim(), false);
  setup.advance(1);
  assert.equal(await createFeedbackController(setup.options).claim(), true);
  setup.advance(60);
  assert.equal(await setup.controller.claim(), false);
  assert.equal(setup.data[feedbackStorageKey].impressionCount, 2);
});

test('Not now keeps the cooldown and a permanent dismissal survives restart', async () => {
  const setup = fixture();
  await qualify(setup);
  await setup.controller.claim();
  await setup.controller.dismiss(false);
  assert.equal(await setup.controller.status(), false);
  setup.advance(30);
  assert.equal(await setup.controller.status(), true);
  await setup.controller.dismiss(true);
  assert.equal(await createFeedbackController(setup.options).status(), false);
});

test('all five scores open the intended fixed URL and end future invitations', async () => {
  for (const score of [1, 2, 3, 4, 5]) {
    const setup = fixture();
    await qualify(setup);
    assert.equal(await setup.controller.rate(score), true);
    assert.deepEqual(setup.opened, [
      {url: score < 4 ? feedbackUrl : reviewUrl}
    ]);
    assert.equal(await setup.controller.status(), false);
    setup.advance(60);
    assert.equal(await createFeedbackController(setup.options).status(), false);
  }
});

test('invalid scores leave both tabs and persistent state alone', async () => {
  const setup = fixture();
  for (const score of [0, 6, 2.5, '5', null, undefined]) {
    assert.equal(await setup.controller.rate(score), false);
  }
  assert.deepEqual(setup.opened, []);
  assert.deepEqual(setup.data, {});
});

test('retrying after a lost success response opens the destination once', async () => {
  const setup = fixture();
  await qualify(setup);
  await setup.controller.rate(5);
  assert.equal(await createFeedbackController(setup.options).rate(5), true);
  assert.deepEqual(setup.opened, [{url: reviewUrl}]);
});

test('failed navigation allows retry and storage failures after opening never request a duplicate tab', async () => {
  const setup = fixture();
  await qualify(setup);
  const failed = createFeedbackController({
    ...setup.options,
    openTab: async () => {
      throw Error('Tab closed');
    }
  });
  await assert.rejects(failed.rate(5), /Tab closed/);
  assert.equal(await setup.controller.status(), true);

  setup.options.storage.set = async () => {
    throw Error('Storage unavailable');
  };
  assert.equal(await setup.controller.rate(5), true);
  assert.equal(setup.opened.length, 1);
});

test('a failed impression write cannot authorize a prompt and later operations recover', async () => {
  const setup = fixture();
  await qualify(setup);
  const save = setup.options.storage.set;
  setup.options.storage.set = async () => {
    throw Error('Storage unavailable');
  };
  await assert.rejects(setup.controller.claim(), /Storage unavailable/);
  assert.equal(setup.data[feedbackStorageKey].impressionCount, 0);
  setup.options.storage.set = save;
  assert.equal(await setup.controller.claim(), true);
});

test('searches continue through feedback storage failures and incognito searches skip tracking', async () => {
  const source = readFileSync(
    new URL('../src/background/main.js', import.meta.url),
    'utf8'
  );
  const start = source.indexOf('async function initSearch(');
  const end = source.indexOf('\nasync function searchImage(', start);
  for (const incognito of [false, true]) {
    const recorded = [];
    const run = runInNewContext(`(${source.slice(start, end)})`, {
      targetEnv: 'chrome',
      browser: {
        extension: {inIncognitoContext: incognito},
        tabs: {get: async () => ({index: 0, windowId: 1})}
      },
      feedback: {
        recordSearch: async id => {
          recorded.push(id);
          throw Error('Storage unavailable');
        }
      },
      checkSearchEngineAccess() {},
      searchImage: async () => ({
        openedCount: 1,
        failed: [],
        unsupported: [],
        tabs: []
      })
    });
    const result = await run(
      {sourceTabId: 1, feedbackSubmissionId: 'submission'},
      [{}, {}]
    );
    assert.equal(result.openedCount, 2);
    assert.deepEqual(recorded, incognito ? [] : ['submission']);
  }
});
