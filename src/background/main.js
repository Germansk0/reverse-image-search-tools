import {v4 as uuidv4} from 'uuid';
import Queue from 'p-queue';

import {initStorage} from 'storage/init';
import {isStorageReady, encodeStorageData} from 'storage/storage';
import storage from 'storage/storage';
import {
  getAvailableEngines,
  getEnabledEngines,
  getSupportedEngines,
  getSearches,
  createSession,
  showNotification,
  captureImage,
  hasModule,
  insertBaseModule,
  fetchImage,
  isContextMenuSupported,
  checkSearchEngineAccess,
  getEngineMenuIcon,
  convertProcessedImage,
  canShare,
  getExtensionUrlPattern,
  getImageUrlFromContextMenuEvent,
  processImageUrl,
  sendLargeMessage,
  processLargeMessage,
  processMessageResponse,
  setAppVersion,
  getStartupState,
  getNetRequestRuleIds,
  getAppTheme,
  getLargeImageMessage,
  showPage,
  getOpenerTabId,
  addTabRevision
} from 'utils/app';
import {
  getText,
  insertCSS,
  executeScript,
  createTab,
  getNewTabUrl,
  isValidTab,
  getActiveTab,
  dataUrlToBlob,
  blobToDataUrl,
  isMobile,
  getPlatform,
  getBrowser,
  stringToInt,
  isIndexedDbSupported,
  runOnce
} from 'utils/common';
import {getScriptFunction} from 'utils/scripts';
import {searchGoogleImages, searchPinterest} from 'utils/engines';
import registry from 'utils/registry';
import {optionKeys, engines, chromeMobileUA, chromeDesktopUA} from 'utils/data';
import {aiChatUrls, isAiChatDestination, isAiChatEngine, isAiSignInPage, supportsAiSignInRecovery} from 'utils/aiProviders';
import {targetEnv, mv3, releaseBuild} from 'utils/config';
import {releaseEngines} from 'utils/releaseEngines';
import {createFeedbackController} from 'utils/feedback';
import {prepareInterfaceLanguage} from 'utils/localization';
import {trackFeedbackRating, trackSearchFailure, trackSearchUsage} from 'utils/usageStatistics';

const queue = new Queue({concurrency: 1});
const feedback = createFeedbackController({
  storage,
  openTab: properties => browser.tabs.create(properties),
  reportRating: (score, options) => trackFeedbackRating(score, options).catch(() => {})
});

async function addContentRequestListener({
  url,
  origin = '',
  referrer = '',
  tabId,
  token
} = {}) {
  if (mv3) {
    const ruleId = getNetRequestRuleIds()[0];

    const ruleAction = {type: 'modifyHeaders'};

    const requestHeaders = [];
    if (referrer) {
      requestHeaders.push({
        header: 'Referer',
        operation: 'set',
        value: referrer
      });
    }

    const responseHeaders = [];
    if (origin) {
      responseHeaders.push(
        {
          header: 'Access-Control-Allow-Origin',
          operation: 'set',
          value: origin
        },
        {
          header: 'Access-Control-Allow-Credentials',
          operation: 'set',
          value: 'true'
        }
      );
    }

    if (requestHeaders.length) {
      ruleAction.requestHeaders = requestHeaders;
    }

    if (responseHeaders.length) {
      ruleAction.responseHeaders = responseHeaders;
    }

    await browser.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          action: ruleAction,
          condition: {
            tabIds: [tabId],
            urlFilter: `${url}*`,
            resourceTypes: ['xmlhttprequest', 'other']
          }
        }
      ]
    });

    browser.alarms.create(`delete-net-request-session-rule_${ruleId}`, {
      delayInMinutes: 2
    });

    return ruleId;
  } else {
    let requestId;
    let origin;

    const requestCallback = function (details) {
      const tokenHeader = details.requestHeaders.find(
        header =>
          header.name.toLowerCase() === 'accept' &&
          header.value === token &&
          details.url === url &&
          details.method === 'GET'
      );
      if (tokenHeader) {
        tokenHeader.value = '*/*';
      }

      if (tokenHeader || details.requestId === requestId) {
        requestId = details.requestId;

        if (referrer) {
          const referrerHeader = details.requestHeaders.find(
            header => header.name.toLowerCase() === 'referer'
          );

          if (referrerHeader) {
            referrerHeader.value = referrer;
          } else {
            details.requestHeaders.push({
              name: 'Referer',
              value: referrer
            });
          }
        }

        const originHeader = details.requestHeaders.find(
          header => header.name.toLowerCase() === 'origin'
        );

        if (originHeader) {
          origin = originHeader.value;
        }

        return {requestHeaders: details.requestHeaders};
      }
    };

    const requestExtraInfo = ['blocking', 'requestHeaders'];
    if (targetEnv !== 'firefox') {
      requestExtraInfo.push('extraHeaders');
    }

    browser.webRequest.onBeforeSendHeaders.addListener(
      requestCallback,
      {
        urls: ['<all_urls>'],
        types: ['xmlhttprequest']
      },
      requestExtraInfo
    );

    const responseCallback = function (details) {
      if (details.requestId === requestId && origin) {
        const allowOriginHeader = details.responseHeaders.find(
          header => header.name.toLowerCase() === 'access-control-allow-origin'
        );

        if (allowOriginHeader) {
          allowOriginHeader.value = origin;
        } else {
          details.responseHeaders.push({
            name: 'Access-Control-Allow-Origin',
            value: origin
          });
        }

        const allowCredentialsHeader = details.responseHeaders.find(
          header =>
            header.name.toLowerCase() === 'access-control-allow-credentials'
        );

        if (allowCredentialsHeader) {
          allowCredentialsHeader.value = 'true';
        } else {
          details.responseHeaders.push({
            name: 'Access-Control-Allow-Credentials',
            value: 'true'
          });
        }

        return {responseHeaders: details.responseHeaders};
      }
    };

    const responseExtraInfo = ['blocking', 'responseHeaders'];
    if (targetEnv !== 'firefox') {
      responseExtraInfo.push('extraHeaders');
    }

    browser.webRequest.onHeadersReceived.addListener(
      responseCallback,
      {
        urls: ['<all_urls>'],
        types: ['xmlhttprequest']
      },
      responseExtraInfo
    );

    const completeCallback = function (details) {
      if (details.requestId === requestId) {
        removeCallbacks();
      }
    };

    const removeCallbacks = function () {
      window.clearTimeout(timeoutId);
      browser.webRequest.onBeforeSendHeaders.removeListener(requestCallback);
      browser.webRequest.onHeadersReceived.removeListener(responseCallback);
      browser.webRequest.onCompleted.removeListener(completeCallback);
      browser.webRequest.onErrorOccurred.removeListener(completeCallback);
    };
    const timeoutId = window.setTimeout(removeCallbacks, 120000); // 2 minutes

    browser.webRequest.onCompleted.addListener(completeCallback, {
      urls: ['<all_urls>'],
      types: ['xmlhttprequest']
    });
    browser.webRequest.onErrorOccurred.addListener(completeCallback, {
      urls: ['<all_urls>'],
      types: ['xmlhttprequest']
    });
  }
}

async function removeContentRequestListener({ruleId} = {}) {
  if (mv3) {
    await browser.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId]
    });

    await browser.alarms.clear(`delete-net-request-session-rule_${ruleId}`);
  }
}

async function setUserAgentHeader({tabId, tabUrl, userAgent} = {}) {
  const ruleId = getNetRequestRuleIds()[0];

  if (targetEnv === 'safari') {
    await browser.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              {header: 'User-Agent', operation: 'set', value: userAgent}
            ]
          },
          condition: {
            // Safari: tabIds is not supported
            urlFilter: `${tabUrl}*`,
            resourceTypes: [
              'font',
              'image',
              'main_frame',
              'media',
              'ping',
              'script',
              'stylesheet',
              'sub_frame',
              'websocket',
              'xmlhttprequest',
              'other'
            ]
          }
        }
      ]
    });

    browser.alarms.create(`delete-net-request-session-rule_${ruleId}`, {
      delayInMinutes: 10
    });
  } else if (mv3) {
    await browser.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              {header: 'User-Agent', operation: 'set', value: userAgent}
            ]
          },
          condition: {
            tabIds: [tabId],
            resourceTypes: [
              'font',
              'image',
              'main_frame',
              'media',
              'ping',
              'script',
              'stylesheet',
              'sub_frame',
              'websocket',
              'xmlhttprequest',
              'other'
            ]
          }
        }
      ]
    });

    browser.alarms.create(`delete-net-request-session-rule_${ruleId}`, {
      delayInMinutes: 10
    });
  } else {
    return setWebRequestUserAgentHeader({tabId, userAgent});
  }

  return ruleId;
}

function setWebRequestUserAgentHeader({tabId, userAgent} = {}) {
  const engineRequestCallback = function (details) {
    for (const header of details.requestHeaders) {
      if (header.name.toLowerCase() === 'user-agent') {
        header.value = userAgent;
        break;
      }
    }
    return {requestHeaders: details.requestHeaders};
  };

  browser.webRequest.onBeforeSendHeaders.addListener(
    engineRequestCallback,
    {
      urls: ['http://*/*', 'https://*/*'],
      tabId
    },
    ['blocking', 'requestHeaders']
  );

  return engineRequestCallback;
}

async function createMenuItem(item) {
  return new Promise((resolve, reject) => {
    let menuItemId;

    function callback() {
      if (browser.runtime.lastError) {
        reject(browser.runtime.lastError);
      }

      resolve(menuItemId);
    }

    // creates context menu item for current instance
    menuItemId = browser.contextMenus.create(item, callback);
  });
}

async function removeMenuItem(menuItemId, {throwError = false} = {}) {
  // Safari 18: contextMenus.remove crashes the extension process
  // when the menu item to be removed was created from a previous instance
  // of a non-persistent background page.

  try {
    // removes context menu item from current instance
    await browser.contextMenus.remove(menuItemId);
  } catch (err) {
    if (throwError) {
      throw err;
    }
  }
}

async function removeAllMenuItems() {
  // removes context menu items from all instances
  await browser.contextMenus.removeAll();
}

async function createMenu() {
  await prepareInterfaceLanguage();
  const context = {
    name: 'private',
    active: browser.extension.inIncognitoContext
  };

  if (['chrome', 'edge', 'opera'].includes(targetEnv)) {
    const {menuItems: currentItems} = await storage.get('menuItems', {context});

    for (const itemId of currentItems) {
      await removeMenuItem(itemId);
    }
  } else {
    await removeAllMenuItems();
  }

  const {showInContextMenu} = await storage.get('showInContextMenu');
  const newItems = showInContextMenu ? await getMenuItems() : [];

  await storage.set({menuItems: newItems.map(item => item.id)}, {context});

  try {
    for (const item of newItems) {
      await createMenuItem(item);
    }
  } catch (err) {
    // The storage may have been cleared, and the context menu state is
    // no longer known. All menu items are removed and the menu is recreated.

    await removeAllMenuItems();

    for (const item of newItems) {
      await createMenuItem(item);
    }

    if (runOnce('createMenuError')) {
      await dispatchMenuChangeEvent();
    }

    throw err;
  }
}

async function dispatchMenuChangeEvent() {
  if (['chrome', 'edge', 'opera'].includes(targetEnv)) {
    // notify the other background script instance
    await storage.set(
      {menuChangeEvent: Date.now()},
      {
        area: mv3 ? 'session' : 'local',
        context: {
          name: 'private',
          active: !browser.extension.inIncognitoContext
        }
      }
    );
  }
}

async function getMenuItem({
  id,
  title = '',
  contexts,
  parent,
  type = 'normal',
  documentUrlPatterns,
  targetUrlPatterns,
  icons
}) {
  const params = {
    id,
    title,
    contexts,
    parentId: parent,
    type
  };

  if (browser.extension.inIncognitoContext) {
    params.id += '_private';
  }

  if (documentUrlPatterns) {
    params.documentUrlPatterns = documentUrlPatterns;
  }
  if (targetUrlPatterns) {
    params.targetUrlPatterns = targetUrlPatterns;
  }
  if (icons) {
    params.icons = icons;
  }

  return params;
}

async function getMenuItems() {
  const env = await getPlatform();

  const options = await storage.get(optionKeys);

  const contexts = [
    'audio',
    'editable',
    'frame',
    'image',
    'link',
    'selection',
    'video'
  ];
  if (env.isFirefox) {
    contexts.push('password');
  }
  if (!env.isAndroid) {
    contexts.push('page');
  }

  const setIcons = env.isFirefox && options.showEngineIcons;

  let theme;
  if (setIcons) {
    theme = await getAppTheme(options.appTheme);
  }

  const documentUrlPatterns = ['http://*/*', 'https://*/*'];
  if (!['safari', 'samsung'].includes(targetEnv)) {
    documentUrlPatterns.push('file:///*');
  }

  const extUrlPattern = getExtensionUrlPattern();
  const searchAllEngines =
    !env.isSamsung && options.searchAllEnginesContextMenu;
  const viewEnabled = options.viewImageContextMenu;
  const shareEnabled = options.shareImageContextMenu && canShare(env);

  const enEngines = await getEnabledEngines(options);

  const items = [];
  const showSeparators = !env.isSamsung;

  async function appendItem(id, properties) {
    items.push(
      await getMenuItem({
        id: `${id}_1`,
        contexts,
        documentUrlPatterns,
        ...properties
      })
    );
    if (extUrlPattern) {
      items.push(
        await getMenuItem({
          id: `${id}_2`,
          contexts: ['image'],
          documentUrlPatterns: [extUrlPattern],
          ...properties
        })
      );
    }
  }

  if (viewEnabled) {
    await appendItem('view', {title: getText('menuItemTitle_viewImage')});
  }
  if (shareEnabled) {
    await appendItem('share', {title: getText('menuItemTitle_shareImage')});
  }
  // Samsung Internet leaves an interactive gap in place of a separator.
  if (showSeparators && enEngines.length && (viewEnabled || shareEnabled)) {
    await appendItem('sep', {type: 'separator'});
  }

  if (enEngines.length === 1) {
    const engine = enEngines[0];
    const title = getText(
      'mainMenuItemTitle_engine',
      getText(`menuItemTitle_${engine}`)
    );
    await appendItem(`search_${engine}`, {title});
  } else if (enEngines.length > 1 && searchAllEngines === 'main') {
    await appendItem('search_allEngines', {
      title: getText('mainMenuItemTitle_allEngines')
    });
  } else if (enEngines.length > 1) {
    if (searchAllEngines === 'sub') {
      await appendItem('search_allEngines', {
        title: getText('menuItemTitle_allEngines'),
        icons: setIcons && getEngineMenuIcon('allEngines', {variant: theme})
      });

      if (showSeparators) {
        await appendItem('sep_allEngines', {type: 'separator'});
      }
    }

    for (const engine of enEngines) {
      await appendItem(`search_${engine}`, {
        title: getText(`menuItemTitle_${engine}`),
        icons: setIcons && getEngineMenuIcon(engine, {variant: theme})
      });
    }
  }

  return items;
}

async function openContentView(message, view, {notifyOnUnavailable = true, ensureBase = false} = {}) {
  const tabId = message.session.sourceTabId;

  if (!(await hasModule({tabId, module: 'base', insert: ensureBase}))) {
    if (notifyOnUnavailable) await showNotification({messageId: 'error_scriptsNotAllowed'});
    return false;
  }

  if (!(await hasModule({tabId, module: 'content'}))) {
    await executeScript({files: ['/src/content/script.js'], tabId});
  }

  const request = {id: 'openView', ...message, view};
  if (ensureBase) {
    await browser.tabs.sendMessage(tabId, request, {frameId: 0});
    return true;
  }

  await sendLargeMessage({
    target: 'tab',
    tabId,
    frameId: 0,
    message: request
  });
  return true;
}

const pendingPanelCaptures = new Map();

async function startPanelCapture({captureRequestId, tabId}, sender) {
  if (sender.url !== browser.runtime.getURL('/src/sidepanel/index.html')) return false;
  const tab = await browser.tabs.get(tabId);
  if (!tab.active || !/^(https?|file):/.test(tab.url || '')) return false;

  const attempt = {tabId, cancelled: false};
  const ready = new Promise(resolve => { attempt.ready = resolve; });
  pendingPanelCaptures.set(captureRequestId, attempt);
  const timeout = setTimeout(() => attempt.ready(false), 2500);
  try {
    const session = {sourceTabId: tabId, captureRequestId, capturePageUrl: tab.url};
    const opened = await openContentView({session}, 'capture', {
      ensureBase: true, notifyOnUnavailable: false
    }).catch(() => false);
    if (!opened) return false;
    if (await ready && !attempt.cancelled) return true;
    await closeCaptureView(tabId, captureRequestId, {messageView: true});
    return false;
  } finally {
    clearTimeout(timeout);
    pendingPanelCaptures.delete(captureRequestId);
  }
}

async function closeCaptureView(tabId, captureRequestId, {messageView = false} = {}) {
  await browser.tabs.sendMessage(
    tabId, {id: 'closeView', view: 'capture', captureRequestId, messageView}, {frameId: 0}
  ).catch(() => {});
}

async function sendPanelCaptureResult(captureRequestId, result) {
  await browser.runtime.sendMessage({id: 'panelCaptureResult', captureRequestId, ...result}).catch(() => {});
}

async function prepareCaptureView(tabId, captureRequestId) {
  return browser.tabs.sendMessage(tabId, {id: 'prepareCapture', captureRequestId}, {frameId: 0});
}

async function storePanelCapture(image) {
  return registry.addStorageItem(image, {
    area: 'memory', expiryTime: 1, receipts: {expected: 1, received: 0}
  });
}

async function captureSelectedArea({area, session}, tabId) {
  const {captureRequestId, sourceTabId, capturePageUrl} = session;
  if (tabId !== sourceTabId) return;

  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab?.active || (capturePageUrl && tab.url !== capturePageUrl)) {
    await closeCaptureView(tabId, captureRequestId);
    return;
  }

  try {
    return await captureFromActiveTab(tab, async sourceIsActive => {
      const ready = await prepareCaptureView(tabId, captureRequestId);
      if (ready && await sourceIsActive()) return captureImage(area, tabId, tab.windowId);
    });
  } catch (error) {
    console.warn('Could not capture the selected area', error);
  }
}

async function captureFromActiveTab(tab, capture) {
  let tabChanged = false;
  const onActivated = info => {
    if (info.windowId === tab.windowId && info.tabId !== tab.id) tabChanged = true;
  };
  async function sourceIsActive() {
    const current = await browser.tabs.get(tab.id);
    return !tabChanged && current.active && current.windowId === tab.windowId && current.url === tab.url &&
      (!current.pendingUrl || current.pendingUrl === tab.url);
  }

  browser.tabs.onActivated.addListener(onActivated);
  try {
    if (!(await sourceIsActive())) return;
    const image = await capture(sourceIsActive);
    if (image && await sourceIsActive()) return image;
  } finally {
    browser.tabs.onActivated.removeListener(onActivated);
  }
}

async function finishPanelCapture(request, tabId) {
  const {captureRequestId, sourceTabId} = request.session;
  if (tabId !== sourceTabId) return;

  let result = {error: true};
  const image = await captureSelectedArea(request, tabId);
  if (image?.imageDataUrl) {
    try {
      const storageId = await storePanelCapture(image);
      result = {storageId};
    } catch (error) {
      console.warn('Could not store the selected area', error);
    }
  }
  await sendPanelCaptureResult(captureRequestId, result);
}

async function showContentSelectionPointer(tabId) {
  return executeScript({
    func: () => {
      if (typeof addTouchListener !== 'undefined') {
        self.addTouchListener();
        self.showPointer();
      }
    },
    code: `
      if (typeof addTouchListener !== 'undefined') {
        addTouchListener();
        showPointer();
      }
    `,
    tabId,
    allFrames: true
  });
}

async function hideContentSelectionPointer(tabId) {
  return executeScript({
    func: () => {
      if (typeof removeTouchListener !== 'undefined') {
        self.removeTouchListener();
        self.hidePointer();
      }
    },
    code: `
      if (typeof removeTouchListener !== 'undefined') {
        removeTouchListener();
        hidePointer();
      }
    `,
    tabId,
    allFrames: true
  });
}

async function getTabUrl(session, search, image, taskId) {
  const engine = search.engine;
  let tabUrl = engines[engine][search.assetType].target;

  if (search.isTaskId) {
    tabUrl = tabUrl.replace('{id}', taskId);
  }

  if (search.assetType === 'url') {
    let imgUrl = image.imageUrl;
    if (engine !== 'ascii2d') {
      imgUrl = encodeURIComponent(imgUrl);
    }
    tabUrl = tabUrl.replace('{imgUrl}', imgUrl);

    if (engine === 'googleImages' && !session.options.localGoogle) {
      tabUrl = `${tabUrl}&gws_rd=cr&gl=US`;
    }
  }

  if (engine === 'googleLens' && !session.options.localGoogle) {
    tabUrl = `${tabUrl}${tabUrl.includes('?') ? '&' : '?'}gws_rd=cr&gl=US`;
  } else if (engine === 'yandex') {
    const host =
      session.options.yandexHost === 'yandex_com' ? 'yandex.com' : 'yandex.ru';
    tabUrl = tabUrl.replace('{host}', host);
  }

  return tabUrl;
}

async function initSearch(session, images) {
  if (['chrome', 'opera'].includes(targetEnv)) {
    checkSearchEngineAccess();
  }

  if (!Array.isArray(images)) {
    images = [images];
  }

  const tab = await browser.tabs.get(session.sourceTabId);
  session.sourceTabIndex = tab.index;
  session.sourceWindowId = tab.windowId;
  if (tab.incognito) delete session.feedbackSubmissionId;

  const summary = {openedCount: 0, failed: [], unsupported: []};
  const resultTabs = [];
  const openedEngines = targetEnv === 'chrome' && tab.incognito === false ? new Set() : null;
  let firstBatchItem = true;
  for (const [index, image] of images.entries()) {
    const panelAttempt = session.panelAiAttempts?.[index];
    const result = await searchImage(session, image, firstBatchItem, openedEngines, panelAttempt);
    summary.openedCount += result.openedCount;
    summary.failed.push(...result.failed);
    summary.unsupported.push(...result.unsupported);
    resultTabs.push(...result.tabs);
    if (result.aiLaunches?.length) {
      (summary.aiLaunches ??= []).push(...result.aiLaunches);
    }
    firstBatchItem = false;
  }
  if (openedEngines?.size) trackSearchUsage(session, openedEngines).catch(() => {});

  if (resultTabs.length > 1 && resultTabs.length === summary.openedCount &&
      resultTabs.every(resultTab => resultTab.windowId === tab.windowId) &&
      typeof browser.tabs.group === 'function') {
    try {
      await browser.tabs.group({
        tabIds: resultTabs.map(resultTab => resultTab.id),
        createProperties: {windowId: tab.windowId}
      });
      summary.grouped = true;
    } catch (error) {
      console.warn('Could not group the search result tabs', error);
    }
  }
  if (resultTabs.length) summary.resultTabIds = resultTabs.map(tab => tab.id);
  return summary;
}

async function searchImage(session, image, firstBatchItem = true, openedEngines, panelAttempt) {
  let tabActive = firstBatchItem;

  tabActive = !session.options.tabInBackgound && tabActive;

  const supportedEngines = await getSupportedEngines(
    image,
    session.engines,
    session.searchMode
  );
  const unsupportedEngines = session.engines.filter(
    item => !supportedEngines.includes(item)
  );
  const result = {openedCount: 0, failed: [], unsupported: unsupportedEngines, tabs: []};
  function reportFailure(engine, stage) {
    result.failed.push(engine);
    if (openedEngines) trackSearchFailure(engine, stage).catch(() => {});
  }

  if (unsupportedEngines.length && !session.inlineFeedback) {
    await showNotification({
      messageId: 'error_invalidSearchMethod',
      type: 'unsupportedError'
    }).catch(() => {});
  }

  const searches = await getSearches(
    image,
    supportedEngines,
    session.searchMode
  );

  const altReceiptSearches = searches.filter(item => item.isAltImage);

  const imageStorageArea = isIndexedDbSupported() ? 'indexeddb' : 'local';

  let altImage, altImageId;
  if (altReceiptSearches.length) {
    try {
      altImage = await convertProcessedImage(image, {newType: 'image/png'});
      if (altImage) {
        altImageId = await registry.addStorageItem(altImage, {
          receipts: {expected: altReceiptSearches.length, received: 0},
          expiryTime: 10.0,
          area: imageStorageArea
        });
      }
    } catch (error) {
      console.warn('Could not prepare a converted image', error);
    }
  }

  // Never report a converted-image search as opened when preparation failed.
  // Other engines can still use the original image.
  let runnableSearches = searches.filter(item => {
    if (item.isAltImage && !altImageId) {
      reportFailure(item.engine, 'prepare');
      return false;
    }
    return true;
  });
  const receiptSearches = runnableSearches.filter(
    item => item.sendsReceipt && !item.isAltImage
  );

  let imageId;
  if (receiptSearches.length) {
    try {
      imageId = await registry.addStorageItem(image, {
        receipts: {expected: receiptSearches.length, received: 0},
        expiryTime: 10.0,
        area: imageStorageArea
      });
    } catch (error) {
      console.warn('Could not prepare the original image', error);
    }
    if (!imageId) {
      const unavailable = new Set(receiptSearches);
      for (const search of receiptSearches) reportFailure(search.engine, 'prepare');
      runnableSearches = runnableSearches.filter(item => !unavailable.has(item));
    }
  }

  let firstEngine = firstBatchItem;
  for (const search of runnableSearches) {
    session.sourceTabIndex += 1;

    let img, imgId;
    if (search.isAltImage && altImageId) {
      img = altImage;
      imgId = altImageId;
    } else {
      img = image;
      imgId = imageId;
    }

    try {
      const tracked = panelAttempt && supportsAiSignInRecovery(search.engine) ? panelAttempt : undefined;
      const tab = await searchEngine(session, search, img, imgId, tabActive, tracked);
      result.openedCount += 1;
      openedEngines?.add(search.engine);
      if (Number.isInteger(tab?.id)) result.tabs.push(tab);
      if (tracked && Number.isInteger(tab?.id)) {
        (result.aiLaunches ??= []).push({engine: search.engine, index: tracked.index, tabId: tab.id});
      }
    } catch (error) {
      console.error(`Could not open search for ${search.engine}`, error);
      reportFailure(search.engine, 'launch');
      continue;
    }

    if (firstEngine && session.closeSourceTab) {
      try {
        await browser.tabs.remove(session.sourceTabId);
        session.sourceTabId = -1;
        session.sourceTabIndex -= 1;
      } catch (error) {
        console.warn('Could not close the source tab', error);
      }
    }

    tabActive = false;
    firstEngine = false;
  }

  if (result.failed.length && !session.inlineFeedback) {
    await showNotification({messageId: 'error_internalError'}).catch(() => {});
  }
  return result;
}

async function searchEngine(session, search, image, imageId, tabActive, panelAttempt) {
  let taskId;
  let tabSetupDataId;

  if (search.sendsReceipt) {
    tabSetupDataId = uuidv4();

    taskId = await registry.addStorageItem(
      {session, search, imageId, tabSetupDataId, panelAttempt},
      {
        receipts: {expected: 1, received: 0},
        expiryTime: 10.0,
        isTask: true
      }
    );
  }

  const token = uuidv4();
  const beaconToken = targetEnv === 'samsung' ? uuidv4() : '';

  const tabUrl = await getTabUrl(session, search, image, taskId);

  const tabSetupData = {steps: []};

  const userAgent = await getRequiredUserAgent(search);
  if (userAgent) {
    tabSetupData.steps.push({
      id: 'setUserAgent',
      tabUrl,
      userAgent,
      beaconToken
    });
  }

  if (taskId) {
    tabSetupData.storageId = tabSetupDataId;
    tabSetupData.steps.push({id: 'addTask', taskId});
  }

  const storageItem = {
    tabUrl: beaconToken ? getNewTabUrl(beaconToken) : tabUrl,
    keepHistory: false
  };

  if (!search.sendsReceipt && session.feedbackSubmissionId) {
    storageItem.feedbackSubmissionId = session.feedbackSubmissionId;
  }

  if (tabSetupData.steps.length) {
    storageItem.tabSetupData = tabSetupData;
  }

  await registry.addStorageItem(storageItem, {
    receipts: {expected: 1, received: 0},
    expiryTime: 1.0,
    token
  });

  if (beaconToken) {
    await registry.addStorageItem(
      {tabUrl, keepHistory: false},
      {
        receipts: {expected: 1, received: 0},
        expiryTime: 1.0,
        token: beaconToken
      }
    );
  }

  return createTab({
    token,
    index: session.sourceTabIndex,
    windowId: session.sourceWindowId,
    active: tabActive,
    getTab: targetEnv !== 'samsung' &&
      (session.inlineFeedback || typeof browser.tabs.group === 'function')
  });
}

async function setupTab(tabId, data) {
  const results = {};

  for (const step of data.steps) {
    if (step.id === 'setUserAgent') {
      const ruleId = await setTabUserAgent({
        tabId,
        tabUrl: step.tabUrl,
        userAgent: step.userAgent,
        beaconToken: step.beaconToken,
        tabSetupDataId: data.storageId
      });

      results[step.id] = ruleId;
    } else if (step.id === 'addTask') {
      await registry.addTaskRegistryItem({
        taskId: step.taskId,
        tabId
      });

      results[step.id] = '';
    }
  }

  if (data.storageId && targetEnv !== 'samsung') {
    await registry.addStorageItem(results, {
      receipts: {expected: 1, received: 0},
      expiryTime: 10.0,
      token: data.storageId,
      area: targetEnv === 'firefox' ? 'memory' : 'local'
    });
  }
}

async function setTabUserAgent({
  tabId,
  tabUrl,
  userAgent,
  beaconToken,
  tabSetupDataId
} = {}) {
  if (targetEnv === 'samsung') {
    // Samsung Internet 13: webRequest listener filtering by tab ID
    // provided by tabs.createTab returns requests from different tab.

    function requestCallback(details) {
      removeCallback();

      const callback = setWebRequestUserAgentHeader({
        tabId: details.tabId,
        userAgent
      });

      if (tabSetupDataId) {
        registry.addStorageItem(
          {setUserAgent: callback},
          {
            receipts: {expected: 1, received: 0},
            expiryTime: 10.0,
            token: tabSetupDataId,
            area: 'memory'
          }
        );
      }
    }

    const removeCallback = function () {
      window.clearTimeout(timeoutId);
      browser.webRequest.onBeforeRequest.removeListener(requestCallback);
    };
    const timeoutId = window.setTimeout(removeCallback, 10000); // 10 seconds

    browser.webRequest.onBeforeRequest.addListener(
      requestCallback,
      {
        urls: [getNewTabUrl(beaconToken)],
        types: ['main_frame']
      },
      ['blocking']
    );
  } else {
    return setUserAgentHeader({tabId, tabUrl, userAgent});
  }
}

async function unsetTabUserAgent({tabSetupDataId} = {}) {
  const data = await registry.getStorageItem({storageId: tabSetupDataId});

  if (data && data.setUserAgent) {
    if (['firefox', 'samsung'].includes(targetEnv)) {
      browser.webRequest.onBeforeSendHeaders.removeListener(data.setUserAgent);
    } else {
      await removeContentRequestListener({ruleId: data.setUserAgent});
    }
  }
}

async function getRequiredUserAgent({engine, assetType} = {}) {
  if (await isMobile()) {
    // Certain search engines may need a desktop or mobile user agent.
    if (targetEnv === 'firefox' && ['googleImages', 'ikea'].includes(engine)) {
      return chromeMobileUA;
    } else if (['googleLens'].includes(engine) && assetType === 'image') {
      return chromeDesktopUA;
    }
  }
}

async function execEngine(tabId, engine, taskId, documentId) {
  if (['bing'].includes(engine)) {
    await insertCSS({files: [`/src/engines/css/${engine}.css`], tabId});
  }

  await executeScript({
    func: taskId => (self.taskId = taskId),
    args: [taskId],
    code: `self.taskId = '${taskId}'`,
    tabId, documentId
  });
  await executeScript({files: ['/src/commons-engine/script.js'], tabId, documentId});
  await executeScript({files: [`/src/engines/${engine}/script.js`], tabId, documentId});
}

async function searchClickTarget(session, {onUnavailable} = {}) {
  const ready = await hasModule({
    tabId: session.sourceTabId,
    frameId: session.sourceFrameId,
    module: 'parse',
    insert: true
  });

  if (!ready) {
    return onUnavailable
      ? onUnavailable()
      : showNotification({messageId: 'error_scriptsNotAllowed'});
  }

  try {
    await browser.tabs.sendMessage(
      session.sourceTabId,
      {id: 'parsePage', session},
      {frameId: session.sourceFrameId}
    );
  } catch (error) {
    // Delivery may already have started parsing. Never replay a search here.
    console.warn('Could not confirm page image parsing', error);
    await showNotification({messageId: 'error_pageParseError'});
  }
}

async function handleParseResults(session, images) {
  if (!images.length) {
    await showNotification({messageId: 'error_imageNotFound'});
  } else if (images.length > 1 || images[0].mustConfirm) {
    await openContentView({session, images}, 'confirm');
  } else {
    if (session.sessionType === 'search') {
      await initSearch(session, images);
    } else if (session.sessionType === 'view') {
      await viewImage(session, images[0]);
    }
  }
}

async function onContextMenuItemClick(info, tab) {
  if (targetEnv === 'samsung' && (await isValidTab({tab}))) {
    // Samsung Internet 13: contextMenus.onClicked provides wrong tab index.
    tab = await browser.tabs.get(tab.id);
  }

  const [sessionType, engine] = info.menuItemId.split('_');

  const sessionData = {
    sessionOrigin: 'context',
    sessionType,
    sourceTabId: tab.id,
    sourceTabIndex: tab.index,
    sourceFrameId: typeof info.frameId !== 'undefined' ? info.frameId : 0
  };
  if (sessionType === 'search') {
    sessionData.engine = engine;
  }

  const session = await createSession(sessionData);

  if (sessionType === 'search') {
    const enabled = await getEnabledEngines(session.options);
    if (!enabled.length || session.engines.some(item => !enabled.includes(item))) {
      await showNotification({messageId: enabled.length ? 'error_searchEngineDisabled' : 'error_allEnginesDisabled'});
      return;
    }
  }

  if (sessionType === 'view') {
    if (
      !(await hasModule({
        tabId: session.sourceTabId,
        frameId: session.sourceFrameId,
        module: 'base'
      }))
    ) {
      let processedImage;

      const url = getImageUrlFromContextMenuEvent(info);

      if (url) {
        processedImage = await processImageUrl(url, {session});
      }

      if (processedImage) {
        await viewImage(session, processedImage);
      } else {
        await showNotification({messageId: 'error_scriptsNotAllowed'});
      }
    } else {
      await searchClickTarget(session);
    }
  } else if (sessionType === 'share') {
    if (
      !(await hasModule({
        tabId: session.sourceTabId,
        frameId: session.sourceFrameId,
        module: 'base'
      }))
    ) {
      await showNotification({messageId: 'error_scriptsNotAllowed'});
    } else {
      await searchClickTarget(session);
    }
  } else if (sessionType === 'search') {
    if (session.searchMode === 'capture') {
      if (
        !(await hasModule({
          tabId: session.sourceTabId,
          frameId: session.sourceFrameId,
          module: 'base'
        }))
      ) {
        await showNotification({messageId: 'error_scriptsNotAllowed'});
      } else {
        await openContentView({session: {...session, capturePageUrl: tab.url}}, 'capture');
      }
    } else {
      await searchContextImage(info, session);
    }
  }
}

async function searchContextImage(info, session) {
  const url = getImageUrlFromContextMenuEvent(info);
  if (targetEnv === 'chrome' && /^https?:/i.test(url || '') &&
      session.searchMode === 'selectUrl' && !session.options.imgFullParse &&
      !session.options.detectAltImageDimension) {
    const directImage = await processImageUrl(url, {session, allowDownload: false});
    if (directImage) return initSearch(session, directImage);
  }

  const searchNativeImage = async () => {
    const image = url && await processImageUrl(url, {session});
    if (image) return initSearch(session, image);
    await showNotification({messageId: 'error_scriptsNotAllowed'});
  };
  if (await hasModule({tabId: session.sourceTabId, frameId: session.sourceFrameId, module: 'base'})) {
    return searchClickTarget(session, {onUnavailable: searchNativeImage});
  }
  return searchNativeImage();
}

async function openSearchWorkspace(tab) {
  const url = browser.runtime.getURL('/src/sidepanel/index.html') + '?workspace=tab';
  const windowId = tab?.windowId;
  const tabs = await browser.tabs.query(Number.isInteger(windowId) ? {windowId} : {currentWindow: true});
  const existing = tabs.find(item => item.url === url || item.pendingUrl === url);

  if (existing) {
    try {
      await browser.tabs.update(existing.id, {active: true});
      return;
    } catch {
      // The workspace may have closed while the toolbar click was handled.
    }
  }

  await createTab({url, windowId});
}

function onActionButtonClick(tab) {
  // Sidebar APIs must be called while the toolbar gesture is still active.
  if (browser.sidebarAction?.toggle) {
    return browser.sidebarAction.toggle();
  }
  if (globalThis.chrome?.sidePanel?.open && Number.isInteger(tab?.windowId)) {
    return chrome.sidePanel.open({windowId: tab.windowId});
  }
  return queue.add(() => openSearchWorkspace(tab));
}

async function sendPanelAiOutcome({engine, panelAttempt, tabId, errorId, stage, submitting}) {
  if (!panelAttempt || !supportsAiSignInRecovery(engine) || !Number.isInteger(tabId)) return false;
  return browser.runtime.sendMessage({
    id: 'panelAiOutcome', engine, panelAttempt, tabId, errorId, stage, submitting
  }).catch(() => false);
}

function isAiProviderSender(engine, sender) {
  return supportsAiSignInRecovery(engine) && sender.frameId === 0 &&
    sender.url && new URL(sender.url).origin === new URL(aiChatUrls[engine]).origin;
}

function getSignInErrorId(engine, fromContextMenu) {
  return targetEnv === 'chrome' && fromContextMenu && isAiChatEngine(engine)
    ? 'error_engineSignInContext'
    : 'error_engineSignIn';
}

async function submitPanelSearch({images, imageUrl, searchModeOverride, selectedEngines, sourceTabId, imageSource, panelAttemptId, imageIndexes, feedbackSubmissionId}) {
  const rejected = {accepted: false, openedCount: 0, failed: [], unsupported: []};
  const input = searchModeOverride === 'browse' ? images : searchModeOverride === 'url' && imageUrl
    ? {imageUrl}
    : null;
  if (!input || !selectedEngines?.length) return rejected;

  const tab = Number.isInteger(sourceTabId) ? await browser.tabs.get(sourceTabId) : await getActiveTab();
  const session = await createSession({
    sessionOrigin: 'action',
    sessionType: 'search',
    searchMode: searchModeOverride,
    sourceTabId: tab.id,
    sourceTabIndex: tab.index,
    imageSource: searchModeOverride === 'url' ? 'image_url'
      : ['capture', 'clipboard_image'].includes(imageSource) ? imageSource : 'upload',
    inlineFeedback: true
  });
  const enabled = new Set(await getEnabledEngines(session.options));
  session.engines = [...new Set(selectedEngines)].filter(item => enabled.has(item));
  if (!session.engines.length) return rejected;

  if (typeof panelAttemptId === 'string' && targetEnv === 'chrome') {
    session.feedbackSubmissionId = feedbackSubmissionId || panelAttemptId;
    const count = Array.isArray(input) ? input.length : 1;
    session.panelAiAttempts = Array.from({length: count}, (_, index) => ({
      id: panelAttemptId,
      index: imageIndexes?.[index] ?? index
    }));
  }
  const summary = await initSearch(session, input);
  return {accepted: summary.openedCount > 0, ...summary};
}

async function initShare() {
  const tab = await getActiveTab();

  const session = await createSession({
    sessionOrigin: 'action',
    sessionType: 'share',
    sourceTabId: tab.id,
    sourceTabIndex: tab.index
  });

  await openContentView({session}, 'select');

  if (await hasModule({tabId: session.sourceTabId, module: 'base'})) {
    await showContentSelectionPointer(session.sourceTabId);
  }
}

async function initView() {
  const tab = await getActiveTab();

  const session = await createSession({
    sessionOrigin: 'action',
    sessionType: 'view',
    sourceTabId: tab.id,
    sourceTabIndex: tab.index
  });

  await openContentView({session}, 'select');

  if (await hasModule({tabId: session.sourceTabId, module: 'base'})) {
    await showContentSelectionPointer(session.sourceTabId);
  }
}

async function viewImage(session, image) {
  let tabUrl;

  if (image.hasOwnProperty('imageDataUrl')) {
    const storageId = await registry.addStorageItem(image, {
      receipts: {expected: 1, received: 0},
      expiryTime: 1.0,
      area: 'memory'
    });

    tabUrl = `${browser.runtime.getURL(
      '/src/view/index.html'
    )}?id=${storageId}`;
  } else {
    tabUrl = image.imageUrl;
  }

  await browser.tabs.create({url: tabUrl, index: session.sourceTabIndex + 1});
}

async function setContextMenu() {
  await createMenu();

  await dispatchMenuChangeEvent();
}

async function setBrowserAction() {
  await prepareInterfaceLanguage();
  const action = mv3 ? browser.action : browser.browserAction;
  await action.setPopup({popup: ''});
  await action.setTitle({title: getText('extensionName')});
  if (globalThis.chrome?.sidePanel?.setPanelBehavior) {
    // Let action.onClicked grant activeTab before it opens the side panel.
    await chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: false});
  }
}

async function getMessagePort(id) {
  return registry.getStorageItem({storageId: id, saveReceipt: true});
}

async function setMessagePort(id, port) {
  await registry.addStorageItem(port, {
    receipts: {expected: 1, received: 0},
    expiryTime: 1.0,
    area: 'memory',
    token: id
  });
}

async function processMessage(request, sender) {
  if (request.id === 'searchHandoffComplete') {
    if (targetEnv === 'chrome' && sender.id === browser.runtime.id && sender.frameId === 0 &&
        sender.tab?.incognito === false && typeof request.submissionId === 'string') {
      await feedback.recordSearch(request.submissionId).catch(() => {});
    }
    return;
  }
  if (request.id?.startsWith('feedback')) {
    const panelUrl = browser.runtime.getURL('/src/sidepanel/index.html');
    if (targetEnv !== 'chrome' || browser.extension.inIncognitoContext || sender.tab?.incognito ||
        sender.url?.split('?')[0] !== panelUrl) return false;
    try {
      if (request.id === 'feedbackPromptStatus') return await feedback.status();
      if (request.id === 'feedbackPromptClaim') return await feedback.claim();
      if (request.id === 'feedbackDismiss') return await feedback.dismiss();
      if (request.id === 'feedbackRate') return await feedback.rate(request.score, {preview: request.preview === true});
    } catch {
      return false;
    }
    return false;
  }
  if (request.id === 'showOverlay') {
    await openContentView(
      {
        session: request.session || {sourceTabId: sender.tab.id},
        message: request.message
      },
      'overlay'
    );
  } else if (request.id === 'startPanelCapture') {
    return startPanelCapture(request, sender).catch(() => false);
  } else if (request.id === 'panelCaptureReady') {
    const attempt = pendingPanelCaptures.get(request.captureRequestId);
    if (attempt && attempt.tabId === sender.tab?.id && sender.frameId > 0 &&
        new URL(sender.url).pathname === '/src/capture/index.html') {
      attempt.ready(true);
    }
  } else if (request.id === 'cancelPanelCapture') {
    if (sender.url === browser.runtime.getURL('/src/sidepanel/index.html')) {
      const attempt = pendingPanelCaptures.get(request.captureRequestId);
      if (attempt && attempt.tabId === request.tabId) {
        attempt.cancelled = true;
        attempt.ready(false);
      }
      await closeCaptureView(request.tabId, request.captureRequestId, {messageView: true});
    }
  } else if (request.id === 'cancelView') {
    if (request.view === 'capture' && request.captureRequestId) {
      await closeCaptureView(sender.tab.id, request.captureRequestId);
      await sendPanelCaptureResult(request.captureRequestId, {cancelled: true});
      return;
    }
    if (request.view === 'select') {
      hideContentSelectionPointer(sender.tab.id);
    }
    browser.tabs.sendMessage(
      sender.tab.id,
      {id: 'closeView', view: request.view, messageView: request.messageView},
      {frameId: 0}
    );
  } else if (request.id === 'discardView') {
    if (request.view === 'select') {
      hideContentSelectionPointer(sender.tab.id);
    }
  } else if (request.id === 'panelSearchSubmit') {
    try {
      const panelAttemptId = request.panelAttemptId &&
        sender.url?.split('?')[0] === browser.runtime.getURL('/src/sidepanel/index.html')
        ? request.panelAttemptId : undefined;
      return await submitPanelSearch({...request, panelAttemptId});
    } catch (error) {
      console.error('Could not start search', error);
      return {accepted: false};
    }
  } else if (request.id === 'imageSelectionSubmit') {
    hideContentSelectionPointer(sender.tab.id);
    searchClickTarget(request.session);
  } else if (request.id === 'imageConfirmationSubmit') {
    browser.tabs.sendMessage(
      sender.tab.id,
      {id: 'closeView', view: 'confirm'},
      {frameId: 0}
    );

    if (request.session.sessionType === 'search') {
      await initSearch(request.session, request.image);
    } else if (request.session.sessionType === 'view') {
      await viewImage(request.session, request.image);
    }
  } else if (request.id === 'imageCaptureSubmit') {
    const tabId = sender.tab.id;
    if (request.session.captureRequestId) {
      await finishPanelCapture(request, tabId);
      return;
    }

    const image = await captureSelectedArea(request, tabId);
    if (image) {
      await initSearch(request.session, image);
    } else {
      await showNotification({messageId: 'panel_captureFailed'});
    }
  } else if (request.id === 'pageParseSubmit') {
    if (
      request.session.sessionOrigin === 'action' &&
      request.images.length <= 1 &&
      !request.images[0]?.mustConfirm
    ) {
      browser.tabs.sendMessage(
        sender.tab.id,
        {id: 'closeView', view: 'select'},
        {frameId: 0}
      );
    }

    handleParseResults(request.session, request.images);
  } else if (request.id === 'initShare') {
    initShare();
  } else if (request.id === 'initView') {
    initView();
  } else if (request.id === 'pageParseError') {
    if (request.session.sessionOrigin === 'action') {
      browser.tabs.sendMessage(
        sender.tab.id,
        {id: 'closeView', view: 'select'},
        {frameId: 0}
      );
    }

    showNotification({messageId: 'error_pageParseError'});
  } else if (request.id === 'addContentRequestListener') {
    return addContentRequestListener({
      url: request.url,
      origin: request.origin,
      referrer: request.referrer,
      tabId: sender.tab.id,
      token: request.token
    });
  } else if (request.id === 'removeContentRequestListener') {
    await removeContentRequestListener({ruleId: request.ruleId});
  } else if (request.id === 'unsetTabUserAgent') {
    await unsetTabUserAgent({tabSetupDataId: request.tabSetupDataId});
  } else if (request.id === 'fetchImage') {
    const imageBlob = await fetchImage(request.url);
    const imageDataUrl = imageBlob && (await blobToDataUrl(imageBlob));
    return Promise.resolve(imageDataUrl);
  } else if (request.id === 'notification') {
    if (targetEnv === 'chrome' && sender.tab?.incognito === false &&
        Object.hasOwn(engines, request.engine) && request.stage) {
      trackSearchFailure(request.engine, request.stage).catch(() => {});
    }
    if (request.panelAttempt && isAiProviderSender(request.engine, sender)) {
      await sendPanelAiOutcome({
        engine: request.engine,
        panelAttempt: request.panelAttempt,
        tabId: sender.tab?.id,
        errorId: request.messageId,
        stage: request.stage
      });
      return;
    }
    let message = request.message;
    if (request.engine && request.messageId) {
      await prepareInterfaceLanguage();
      const errorId = request.messageId === 'error_engineSignIn'
        ? getSignInErrorId(request.engine, request.fromContextMenu)
        : request.messageId;
      message = errorId === 'error_invalidImageSize'
        ? getLargeImageMessage(request.engine, request.maxSize)
        : getText(errorId, getText(`engineName_${request.engine}`));
    }
    await showNotification({
      message,
      messageId: request.engine ? undefined : request.messageId,
      title: request.title,
      type: request.type
    });
  } else if (['aiSearchSubmitting', 'aiSearchSubmitted'].includes(request.id)) {
    if (isAiProviderSender(request.engine, sender)) {
      await sendPanelAiOutcome({
        engine: request.engine, panelAttempt: request.panelAttempt, tabId: sender.tab?.id,
        submitting: request.id === 'aiSearchSubmitting'
      });
    }
  } else if (request.id === 'routeMessage') {
    const routedMessage = request.message;
    if (request.setSenderTabId) {
      routedMessage.senderTabId = sender.tab.id;
    }
    if (request.setSenderFrameId) {
      routedMessage.senderFrameId = sender.frameId;
    }

    const params = [
      request.messageTabId ? request.messageTabId : sender.tab.id,
      routedMessage
    ];
    if (request.hasOwnProperty('messageFrameId')) {
      params.push({frameId: request.messageFrameId});
    }

    browser.tabs.sendMessage(...params);
  } else if (request.id === 'getPlatform') {
    return getPlatform();
  } else if (request.id === 'getBrowser') {
    return getBrowser();
  } else if (request.id === 'storageRequest') {
    const data = await registry.getStorageItem({
      storageId: request.storageId,
      saveReceipt: request.saveReceipt
    });
    if (data) {
      if (request.asyncResponse) {
        return Promise.resolve(data);
      } else {
        browser.tabs.sendMessage(
          sender.tab.id,
          {id: 'storageResponse', storageItem: data},
          {frameId: sender.frameId}
        );
      }
    }
  } else if (request.id === 'storageReceipt') {
    for (const storageId of request.storageIds) {
      await registry.saveStorageItemReceipt({storageId});
    }
  } else if (request.id === 'taskRequest') {
    const taskIndex = await registry.getTaskRegistryItem({
      tabId: sender.tab.id
    });
    if (taskIndex && Date.now() - taskIndex.addTime < 600000) {
      const task = await registry.getStorageItem({storageId: taskIndex.taskId});
      if (task?.search.isExec && engines[task.search.engine] &&
          getAvailableEngines([task.search.engine]).length) {
        const {engine} = task.search;
        if (isAiChatEngine(engine)) {
          if (sender.frameId !== 0 || !await registry.deleteTaskRegistryItem({
            taskId: taskIndex.taskId, tabId: sender.tab.id
          })) return;
          // Claim the destination document once, even across a reload or worker restart.
          const freshChat = isAiChatDestination(engine, sender.url);
          if (freshChat && sender.documentId) {
            try {
              await execEngine(sender.tab.id, engine, taskIndex.taskId, sender.documentId);
              return;
            } catch {
              // The destination may have closed or navigated before injection.
            }
          }
          // A login redirect can finish while the original document is being claimed.
          const currentTab = supportsAiSignInRecovery(engine) && await browser.tabs.get(sender.tab.id).catch(() => null);
          const signIn = isAiSignInPage(engine, sender.url) ||
            isAiSignInPage(engine, currentTab?.url) || (engine === 'chatgpt' && !freshChat);
          const stage = signIn ? 'access' : 'handoff';
          const errorId = signIn ? getSignInErrorId(engine, task.session.sessionOrigin === 'context') : 'error_engine';
          if (targetEnv === 'chrome' && sender.tab.incognito === false) {
            trackSearchFailure(engine, stage).catch(() => {});
          }
          for (const storageId of [taskIndex.taskId, task.imageId, task.tabSetupDataId]) {
            await registry.saveStorageItemReceipt({storageId});
          }
          if (task.panelAttempt) {
            await sendPanelAiOutcome({
              engine, panelAttempt: task.panelAttempt, tabId: sender.tab.id, errorId, stage
            });
            return;
          }
          await prepareInterfaceLanguage();
          await showNotification({
            message: getText(errorId, getText(`engineName_${engine}`)),
            type: `${engine}Error`
          });
        } else {
          execEngine(sender.tab.id, engine, taskIndex.taskId).catch(error => {
            console.warn('Could not run the search engine', error);
            if (targetEnv === 'chrome' && sender.tab.incognito === false) {
              trackSearchFailure(engine, 'handoff').catch(() => {});
            }
          });
        }
      }
    }
  } else if (request.id === 'optionChange') {
    await onOptionChange();
  } else if (request.id === 'searchImage') {
    const {session, search, image, bookmark} = request;
    if (search.assetType === 'image') {
      image.imageBlob = dataUrlToBlob(image.imageDataUrl);
    }

    try {
      let data;
      if (search.engine === 'googleImages' && !releaseBuild) {
        data = await searchGoogleImages({session, search, image});
      } else if (search.engine === 'pinterest') {
        data = await searchPinterest({image, bookmark});
      }

      return Promise.resolve({data});
    } catch (err) {
      return Promise.resolve({error: err.toString()});
    }
  } else if (request.id === 'showPage') {
    await showPage({url: request.url});
  } else if (request.id === 'setupTab') {
    return setupTab(sender.tab.id, request.data);
  } else if (request.id === 'executeScript') {
    const params = request.params;
    if (request.setSenderTabId) {
      params.tabId = sender.tab.id;
    }
    if (request.setSenderFrameId) {
      params.frameIds = [sender.frameId];
    }

    if (params.func) {
      params.func = getScriptFunction(params.func);
    }

    return executeScript(params);
  } else if (request.id === 'addStorageItem') {
    const storageId = await registry.addStorageItem(
      request.data,
      request.params
    );

    return Promise.resolve(storageId);
  }
}

async function processConnection(port) {
  if (port.name?.startsWith('message')) {
    const id = port.name.split('_')[1];

    await setMessagePort(id, port);

    // Safari 18: messages sent from the runtime.onConnect event handler
    // are no longer delivered, the message needs to be delayed.
    self.setTimeout(function () {
      port.postMessage({transfer: {type: 'connection', complete: true, id}});
    }, 100);
  }
}

function onMessage(request, sender, sendResponse) {
  const response = processLargeMessage({
    request,
    sender,
    requestHandler: processMessage,
    messagePortProvider: getMessagePort
  });

  return processMessageResponse(response, sendResponse);
}

function onConnect(port) {
  processConnection(port);
}

async function onOptionChange() {
  await setupUI();
}

async function onStorageChange(changes, area) {
  if (area === 'local' && changes.interfaceLanguage) {
    await setupUI({notifyOtherInstance: false});
  }
  if (await isStorageReady({area: mv3 ? 'session' : 'local'})) {
    const menuChangeEvent = encodeStorageData('menuChangeEvent', {
      name: 'private',
      active: browser.extension.inIncognitoContext
    });

    if (changes[menuChangeEvent]?.newValue) {
      await queue.add(createMenu);
    }
  }
}

async function onAlarm({name}) {
  if (name.startsWith('delete-storage-item')) {
    const storageId = name.split('_')[1];
    await registry.deleteStorageItem({storageId});
  } else if (name.startsWith('delete-net-request-session-rule')) {
    const ruleId = stringToInt(name.split('_')[1]);
    await browser.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId]
    });
  }
}

async function configureExtensionPages({reason} = {}) {
  if (!['chrome', 'edge', 'opera'].includes(targetEnv)) return;
  if (browser.runtime.setUninstallURL) {
    try {
      await browser.runtime.setUninstallURL('https://reverse-image-search-tools.tilda.ws/uninstall_feedback');
    } catch (error) {
      console.warn('Could not set the uninstall feedback page', error);
    }
  }
  if (reason === 'install') {
    try {
      await browser.tabs.create({url: 'http://reverse-image-search-tools.tilda.ws'});
    } catch (error) {
      console.warn('Could not open the welcome page', error);
    }
  }
}

async function onInstall(details) {
  if (['install', 'update'].includes(details.reason)) {
    const installedAt = Date.now();
    const {install} = await setup({event: 'install'});
    // Reloading an unpacked extension can report an install with existing storage.
    const freshInstall = details.reason === 'install' && install;
    if (freshInstall) {
      const {engines} = await storage.get('engines');
      const defaults = new Set(['googleLens', 'bing', 'yandex', 'tineye']);
      const orderedEngines = releaseBuild
        ? [
            ...releaseEngines,
            ...engines.filter(engine => !releaseEngines.includes(engine))
          ]
        : engines;
      const searchDefaults = {
        disabledEngines: orderedEngines.filter(engine => !defaults.has(engine)),
        sidebarEngineSelection: {mode: 'all'},
        appTheme: 'auto',
        searchModeAction: 'browse',
        tabInBackgound: false,
        imgFullParse: true,
        detectAltImageDimension: true
      };
      if (releaseBuild) {
        searchDefaults.engines = orderedEngines;
      }
      if (targetEnv === 'chrome') {
        searchDefaults.searchAllEnginesContextMenu = 'sub';
        searchDefaults.viewImageContextMenu = true;
        searchDefaults.shareImageContextMenu = false;
        if (!browser.extension.inIncognitoContext) {
          searchDefaults.pendingFirstSearchInstalledAt = installedAt;
        }
      }
      await storage.set(searchDefaults);
    }
    if (freshInstall || releaseBuild) {
      await setupUI();
    }
    await configureExtensionPages({reason: freshInstall ? 'install' : 'update'});
  }
}

async function onStartup() {
  await setup({event: 'startup'});
}

async function onTabReplaced(addedTabId, removedTabId) {
  await addTabRevision({addedTabId, removedTabId});
}

function addContextMenuListener() {
  if (browser.contextMenus) {
    browser.contextMenus.onClicked.addListener(onContextMenuItemClick);
  }
}

function addActionListener() {
  const action = mv3 ? browser.action : browser.browserAction;
  action.onClicked.addListener(tab => {
    onActionButtonClick(tab).catch(error => console.error('Could not open the search panel', error));
  });
}

function addStorageListener() {
  browser.storage.onChanged.addListener(onStorageChange);
}

function addMessageListener() {
  browser.runtime.onMessage.addListener(onMessage);
}

function addConnectListener() {
  browser.runtime.onConnect.addListener(onConnect);
}

function addAlarmListener() {
  browser.alarms.onAlarm.addListener(onAlarm);
}

function addInstallListener() {
  browser.runtime.onInstalled.addListener(onInstall);
}

function addStartupListener() {
  browser.runtime.onStartup.addListener(onStartup);
}

function addTabReplacedListener() {
  // Safari 18: tab.id changes when an extension page is redirected
  // to a website, changes are saved to assign tasks to the correct tab.
  if (['safari'].includes(targetEnv)) {
    browser.tabs.onReplaced.addListener(onTabReplaced);
  }
}

async function setupUI({notifyOtherInstance = true} = {}) {
  const items = [setBrowserAction];

  if (await isContextMenuSupported()) {
    items.push(notifyOtherInstance ? setContextMenu : createMenu);
  }

  await queue.addAll(items);
}

async function setup({event = ''} = {}) {
  const startup = await getStartupState({event});

  if (startup.setupInstance) {
    await runOnce('setupInstance', async () => {
      if (!(await isStorageReady())) {
        await initStorage({data: startup});
      }

      if (['chrome', 'edge', 'opera', 'samsung'].includes(targetEnv)) {
        await insertBaseModule();
      }

      if (startup.update) {
        await setAppVersion();
      }
    });
  }

  if (startup.setupSession) {
    await runOnce('setupSession', async () => {
      if (mv3 && !(await isStorageReady({area: 'session'}))) {
        await initStorage({area: 'session', silent: true});
      }

      if (['samsung'].includes(targetEnv) && !startup.setupInstance) {
        // Samsung Internet: Content script does not always run in restored
        // active tab on startup.
        await insertBaseModule({activeTab: true});
      }

      await setupUI();
      await registry.cleanupRegistry();
    });
  }

  return startup;
}

function init() {
  prepareInterfaceLanguage();
  addContextMenuListener();
  addActionListener();
  addMessageListener();
  addConnectListener();
  addStorageListener();
  addAlarmListener();
  addInstallListener();
  addStartupListener();
  addTabReplacedListener();

  setup();
}

init();
