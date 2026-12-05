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
  const ratings = [];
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
    openTab: async properties => opened.push(properties),
    reportRating: (score, {preview}) => ratings.push({score, preview})
  };
  return {
    data,
    opened,
    ratings,
    options,
    controller: createFeedbackController(options),
    advance(days) {
      timestamp += days * day;
    }
  };
}

async function searches(setup, n, prefix = 'search') {
  for (let i = 0; i < n; i++) await setup.controller.recordSearch(`${prefix}-${i}`);
}

async function qualify(setup) {
  await searches(setup, 3);
}

test('three distinct successful submissions qualify on the first day, including across restart', async () => {
  const setup = fixture();
  await searches(setup, 2);
  assert.equal(await setup.controller.status(), false);
  const restarted = createFeedbackController(setup.options);
  await Promise.all(Array.from({length: 6}, () => restarted.recordSearch('search-1')));
  assert.equal(await restarted.status(), false);
  await restarted.recordSearch('third');
  assert.equal(await restarted.status(), true);
});

test('one panel can claim each invitation, with five new successes and a week between reminders', async () => {
  const setup = fixture();
  await qualify(setup);
  assert.deepEqual(await Promise.all([setup.controller.claim(), setup.controller.claim()]), [true, false]);
  setup.advance(2);
  await searches(setup, 2, 'before-closing');
  await setup.controller.dismiss();
  assert.equal(setup.data[feedbackStorageKey].successfulSearches, 0);
  await searches(setup, 5, 'second');
  setup.advance(6);
  assert.equal(await setup.controller.claim(), false);
  setup.advance(1);
  assert.equal(await createFeedbackController(setup.options).claim(), true);
  setup.advance(20);
  await searches(setup, 4, 'third');
  assert.equal(await setup.controller.claim(), false);
  await setup.controller.recordSearch('third-4');
  assert.equal(await setup.controller.claim(), true);
  setup.advance(30);
  await searches(setup, 10, 'extra');
  assert.equal(await setup.controller.claim(), false);
});

test('upgrading preserves past choices and never treats legacy attempts as successes', async () => {
  const setup = fixture();
  setup.data[feedbackStorageKey] = {searchCount: 5, usedOnMultipleDays: true};
  assert.equal(await setup.controller.claim(), false);
  await qualify(setup);
  assert.equal(await setup.controller.claim(), true);
  setup.data[feedbackStorageKey] = {impressionCount: 1, dismissed: true};
  await qualify(setup);
  assert.equal(await setup.controller.claim(), false);
});

test('all scores open the existing destination and suppress future prompts across restarts', async () => {
  for (const score of [1, 2, 3, 4, 5]) {
    const setup = fixture();
    await qualify(setup);
    assert.equal(await setup.controller.rate(score), true);
    assert.deepEqual(setup.opened, [{url: score < 4 ? feedbackUrl : reviewUrl}]);
    setup.advance(60);
    await searches(setup, 10, 'future');
    assert.equal(await createFeedbackController(setup.options).claim(), false);
  }
});

test('invalid scores leave both tabs and persistent state alone', async () => {
  const setup = fixture();
  for (const score of [0, 6, 2.5, '5', null, undefined]) {
    assert.equal(await setup.controller.rate(score), false);
  }
  assert.deepEqual(setup.opened, []);
  assert.deepEqual(setup.data, {});
  assert.deepEqual(setup.ratings, []);
});

test('a preview can retry a failed tab opening without consuming a real rating', async () => {
  const setup = fixture();
  await qualify(setup);
  const before = structuredClone(setup.data);
  const offline = createFeedbackController({...setup.options, openTab: async () => { throw Error('Cannot open'); }});
  assert.equal(await offline.rate(4, {preview: true}), 'openFailed');
  assert.equal(await setup.controller.rate(4, {preview: true}), true);
  assert.deepEqual(setup.opened, [{url: reviewUrl}]);
  assert.deepEqual(setup.data, before);
  assert.equal(await setup.controller.rate(3), true);
  assert.deepEqual(setup.ratings, [
    {score: 4, preview: true}, {score: 4, preview: true}, {score: 3, preview: false}
  ]);
});

test('retrying after a lost success response opens the destination and reports the rating once', async () => {
  const setup = fixture();
  await qualify(setup);
  assert.deepEqual(await Promise.all([setup.controller.rate(5), setup.controller.rate(5)]), [true, true]);
  assert.equal(await createFeedbackController(setup.options).rate(5), true);
  assert.deepEqual(setup.opened, [{url: reviewUrl}]);
  assert.deepEqual(setup.ratings, [{score: 5, preview: false}]);
});

test('a star choice survives a failed navigation and is saved before any tab opens', async () => {
  const setup = fixture();
  await qualify(setup);
  const failed = createFeedbackController({...setup.options, openTab: async () => { throw Error('Tab closed'); }});
  assert.equal(await failed.rate(2), 'openFailed');
  assert.deepEqual(setup.ratings, [{score: 2, preview: false}]);
  assert.equal(await createFeedbackController(setup.options).status(), false);

  const fresh = fixture();
  fresh.options.storage.set = async () => { throw Error('Storage unavailable'); };
  await assert.rejects(fresh.controller.rate(3), /Storage unavailable/);
  assert.deepEqual(fresh.opened, []);
  assert.deepEqual(fresh.ratings, []);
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

test('only normal-profile extension handoffs count and rating storage errors do not affect searches', async () => {
  const source = readFileSync(new URL('../src/background/main.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function processMessage(');
  const end = source.indexOf('\nasync function processConnection(', start);
  const recorded = [];
  const run = runInNewContext(`(${source.slice(start, end)})`, {
    targetEnv: 'chrome', browser: {runtime: {id: 'extension'}},
    feedback: {recordSearch: async id => { recorded.push(id); throw Error('Storage unavailable'); }}
  });
  const result = {id: 'searchHandoffComplete', submissionId: 'original'};
  const sender = {id: 'extension', frameId: 0, tab: {incognito: false}};
  await run(result, {...sender, tab: {incognito: true}});
  await run(result, {...sender, frameId: 2});
  await run(result, sender);
  assert.deepEqual(recorded, ['original']);
});
