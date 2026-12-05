import {getInterfaceLanguageTag, prepareInterfaceLanguage} from './localization.js';

const endpoint = 'https://gateway.umami.is/api/send';
// The RIST - feedback property's public tracking ID.
const website = '41322133-3161-4348-b4a4-d739eb0ce96a';
const firstSearchWindow = 24 * 60 * 60 * 1000;
const failureStages = new Set(['prepare', 'launch', 'access', 'handoff', 'upload', 'submit']);
let pendingSearchState = Promise.resolve();

export function isUsageStatisticsEnabled(preference = true) {
  return preference === true;
}

async function sendUsageEvent(name, data, path = '/extension/search') {
  await prepareInterfaceLanguage();
  const language = getInterfaceLanguageTag();
  const {version} = browser.runtime.getManifest();

  await fetch(endpoint, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      type: 'event',
      payload: {
        website,
        hostname: 'reverse-image-search-tools.tilda.ws',
        url: path,
        language,
        name,
        data: {...data, language, version}
      }
    })
  });
}

function consumeFirstSearch(searchTime) {
  // Serialize the read and removal so overlapping searches can claim the first search once.
  const state = pendingSearchState.then(async () => {
    const {shareUsageStatistics, pendingFirstSearchInstalledAt} =
      await browser.storage.local.get(['shareUsageStatistics', 'pendingFirstSearchInstalledAt']);
    let firstSearchWithin24h = false;
    if (Number.isFinite(pendingFirstSearchInstalledAt)) {
      await browser.storage.local.remove('pendingFirstSearchInstalledAt');
      const elapsed = searchTime - pendingFirstSearchInstalledAt;
      firstSearchWithin24h = elapsed >= 0 && elapsed <= firstSearchWindow;
    }
    return {shareUsageStatistics, firstSearchWithin24h};
  });
  pendingSearchState = state.catch(() => {});
  return state;
}

export async function trackSearchUsage({sessionOrigin, searchMode, imageSource}, engines) {
  if (browser.extension.inIncognitoContext) return;

  const fromContextMenu = sessionOrigin === 'context';
  const source = searchMode === 'capture' ? 'capture'
    : fromContextMenu ? 'right_click' : imageSource;
  if (!source) return;

  const {shareUsageStatistics, firstSearchWithin24h} = await consumeFirstSearch(Date.now());
  if (!isUsageStatisticsEnabled(shareUsageStatistics)) return;

  const data = {
    source,
    entry_point: fromContextMenu ? 'right_click' : 'side_panel',
    engine: [...engines]
  };
  if (firstSearchWithin24h) data.first_search_within_24h = true;
  await sendUsageEvent('rist_extension_search', data);
}

async function sendSharedUsageEvent(name, data, path) {
  if (browser.extension.inIncognitoContext) return;
  const {shareUsageStatistics} = await browser.storage.local.get('shareUsageStatistics');
  if (!isUsageStatisticsEnabled(shareUsageStatistics)) return;
  await sendUsageEvent(name, data, path);
}

export async function trackSearchFailure(engine, stage) {
  if (!failureStages.has(stage)) return;
  await sendSharedUsageEvent('rist_extension_search_failed', {engine, stage});
}

export function trackFeedbackRating(score, {preview = false} = {}) {
  const name = preview ? 'rist_extension_rating_preview' : 'rist_extension_rating';
  return sendSharedUsageEvent(name, {score}, '/extension/rating');
}
