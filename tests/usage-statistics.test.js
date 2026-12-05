import assert from 'node:assert/strict';
import test from 'node:test';
import {trackFeedbackRating, trackSearchFailure, trackSearchUsage} from '../src/utils/usageStatistics.js';

test('regular Chrome searches send usage by default and respect a saved opt-out', async t => {
  const settings = {interfaceLanguage: 'pl'};
  globalThis.browser = {
    extension: {inIncognitoContext: false},
    runtime: {
      getURL: path => `chrome-extension://test${path}`,
      getManifest: () => ({version: '2.2.0'})
    },
    storage: {
      local: {
        get: async keys => Object.fromEntries([keys].flat().map(key => [key, settings[key]])),
        remove: async key => { delete settings[key]; }
      },
      onChanged: {addListener() {}}
    }
  };
  t.after(() => delete globalThis.browser);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith('chrome-extension:')) {
      const locale = new URL(url).pathname.split('/')[2];
      return Response.json({localeCode: {message: locale}});
    }
    requests.push({url, options});
    return Response.json({});
  });

  const session = {
    sessionOrigin: 'action',
    searchMode: 'browse',
    imageSource: 'clipboard_image',
    sourceTabUrl: 'https://example.test/private',
    imageUrl: 'https://example.test/private.png'
  };
  const engines = new Set(['tineye', 'bing']);
  browser.extension.inIncognitoContext = true;
  await trackSearchUsage(session, engines);
  assert.equal(requests.length, 0);
  browser.extension.inIncognitoContext = false;

  const cases = [
    [session, 'clipboard_image', 'side_panel'],
    [{...session, imageSource: 'upload'}, 'upload', 'side_panel'],
    [{...session, imageSource: 'image_url'}, 'image_url', 'side_panel'],
    [{...session, imageSource: 'capture'}, 'capture', 'side_panel'],
    [{sessionOrigin: 'context', searchMode: 'selectUrl'}, 'right_click', 'right_click'],
    [{sessionOrigin: 'context', searchMode: 'capture'}, 'capture', 'right_click']
  ];
  for (const [search, source, entryPoint] of cases) {
    const previousCount = requests.length;
    await trackSearchUsage(search, engines);
    assert.equal(requests.length, previousCount + 1);
    const {url, options} = requests.at(-1);
    assert.equal(url, 'https://gateway.umami.is/api/send');
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'omit');
    assert.deepEqual(JSON.parse(options.body), {
      type: 'event',
      payload: {
        website: '41322133-3161-4348-b4a4-d739eb0ce96a',
        hostname: 'reverse-image-search-tools.tilda.ws',
        url: '/extension/search',
        language: 'pl',
        name: 'rist_extension_search',
        data: {source, entry_point: entryPoint, language: 'pl', engine: ['tineye', 'bing'], version: '2.2.0'}
      }
    });
  }
  settings.shareUsageStatistics = false;
  await trackSearchUsage(session, engines);
  assert.equal(requests.length, cases.length);

  settings.shareUsageStatistics = true;
  await trackSearchUsage(session, engines);
  assert.equal(requests.length, cases.length + 1);

  const events = () => requests.map(record => JSON.parse(record.options.body).payload);
  const firstSearches = () => events().filter(event => event.data.first_search_within_24h);
  const day = 24 * 60 * 60 * 1000;
  const now = 2 * day;
  t.mock.method(Date, 'now', () => now);
  settings.pendingFirstSearchInstalledAt = now - day;

  browser.extension.inIncognitoContext = true;
  await trackSearchUsage(session, engines);
  await trackSearchFailure('chatgpt', 'submit');
  assert.equal(requests.length, cases.length + 1);
  assert.equal(settings.pendingFirstSearchInstalledAt, now - day);
  browser.extension.inIncognitoContext = false;

  await trackSearchFailure('chatgpt', 'submit');
  assert.equal(events().at(-1).name, 'rist_extension_search_failed');
  assert.deepEqual(events().at(-1).data, {
    engine: 'chatgpt', stage: 'submit', language: 'pl', version: '2.2.0'
  });
  assert.equal(settings.pendingFirstSearchInstalledAt, now - day);
  await trackSearchFailure('pimeyes', undefined);
  assert.equal(requests.length, cases.length + 2);

  await Promise.all([trackSearchUsage(session, engines), trackSearchUsage(session, engines)]);
  assert.equal(requests.length, cases.length + 4);
  assert.equal(firstSearches().length, 1);
  assert.equal(firstSearches()[0].name, 'rist_extension_search');
  assert.equal(settings.pendingFirstSearchInstalledAt, undefined);

  settings.pendingFirstSearchInstalledAt = now - day - 1;
  await trackSearchUsage(session, engines);
  assert.equal(firstSearches().length, 1);
  assert.equal(settings.pendingFirstSearchInstalledAt, undefined);

  settings.pendingFirstSearchInstalledAt = now;
  settings.shareUsageStatistics = false;
  const beforeOptOut = requests.length;
  await trackSearchFailure('chatgpt', 'submit');
  await trackSearchUsage(session, engines);
  assert.equal(requests.length, beforeOptOut);
  settings.shareUsageStatistics = true;
  await trackSearchUsage(session, engines);
  assert.equal(firstSearches().length, 1);

  const beforeRating = requests.length;
  settings.pendingFirstSearchInstalledAt = now;
  settings.shareUsageStatistics = false;
  await trackFeedbackRating(5);
  await trackFeedbackRating(5, {preview: true});
  settings.shareUsageStatistics = true;
  browser.extension.inIncognitoContext = true;
  await trackFeedbackRating(4);
  await trackFeedbackRating(4, {preview: true});
  assert.equal(requests.length, beforeRating);
  browser.extension.inIncognitoContext = false;
  await trackFeedbackRating(3);
  assert.equal(requests.length, beforeRating + 1);
  assert.equal(settings.pendingFirstSearchInstalledAt, now);
  assert.equal(events().at(-1).name, 'rist_extension_rating');
  assert.equal(events().at(-1).url, '/extension/rating');
  assert.deepEqual(events().at(-1).data, {score: 3, language: 'pl', version: '2.2.0'});
  await trackFeedbackRating(4, {preview: true});
  assert.equal(requests.length, beforeRating + 2);
  assert.equal(events().at(-1).name, 'rist_extension_rating_preview');
  assert.equal(events().at(-1).url, '/extension/rating');
  assert.deepEqual(events().at(-1).data, {score: 4, language: 'pl', version: '2.2.0'});
  assert.equal(settings.pendingFirstSearchInstalledAt, now);
});
