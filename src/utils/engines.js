import {v4 as uuidv4} from 'uuid';

import {
  convertProcessedImage,
  getMaxImageUploadSize,
  sendLargeMessage
} from 'utils/app';
import {
  dataUrlToBlob,
  waitForDocumentLoad,
  makeDocumentVisible,
  executeScriptMainContext,
  getBrowserVersion,
  isMobile
} from 'utils/common';
import {targetEnv} from 'utils/config';
import {reportSearchHandoff} from 'utils/feedback';
import {chromeSbiSrc} from 'utils/data';

function getValidHostname({validHostnames = null} = {}) {
  const hostname = window.location.hostname;
  if (validHostnames && !validHostnames.includes(hostname)) {
    throw new Error(`Invalid hostname: ${hostname}`);
  }
  return hostname;
}

async function setFileInputData(
  selector,
  input,
  image,
  {patchInput = false} = {}
) {
  if (patchInput) {
    const eventName = uuidv4();

    await executeScriptMainContext({
      func: 'setFileInputData',
      args: [eventName]
    });

    document.dispatchEvent(
      new CustomEvent(eventName, {
        detail: JSON.stringify({
          selector,
          imageDataUrl: image.imageDataUrl,
          imageFilename: image.imageFilename,
          imageType: image.imageType
        })
      })
    );
  } else {
    const fileData = new File([image.imageBlob], image.imageFilename, {
      type: image.imageType
    });

    const dt = new DataTransfer();
    dt.items.add(fileData);

    input.files = dt.files;
  }
}

async function unsetUserAgent(storageIds) {
  await browser.runtime.sendMessage({
    id: 'unsetTabUserAgent',
    tabSetupDataId: storageIds[2]
  });
}

function showEngineError({errorId, engine, maxSize, stage, panelAttempt, fromContextMenu}) {
  browser.runtime.sendMessage({
    id: 'notification',
    messageId: errorId,
    engine,
    maxSize,
    stage,
    panelAttempt,
    fromContextMenu,
    type: `${engine}Error`
  });
}

function uploadCallback(xhr, callback, engine) {
  try {
    callback(xhr);
  } catch (err) {
    showEngineError({errorId: 'error_engine', engine, stage: 'upload'});

    console.log(err.toString());
    throw err;
  }
}

async function sendReceipt(storageIds) {
  if (storageIds.length) {
    const keys = [...storageIds];
    while (storageIds.length) {
      storageIds.pop();
    }

    await browser.runtime.sendMessage({
      id: 'storageReceipt',
      storageIds: keys
    });
  }
}

async function initSearch(
  searchFn,
  engine,
  taskId,
  {
    engineAccess = null,
    canvasAccess = false,
    documentVisible = false,
    documentLoad = true
  } = {}
) {
  if (documentVisible) {
    makeDocumentVisible();
  }

  if (documentLoad) {
    await waitForDocumentLoad({waitForResources: documentLoad !== 'dom'});
  }

  if (engineAccess) {
    const access = await engineAccess();
    if (typeof access === 'string') {
      showEngineError({errorId: access, engine, stage: 'access'});
      return;
    }
    if (!access) return;
  }

  const task = await browser.runtime.sendMessage({
    id: 'storageRequest',
    asyncResponse: true,
    storageId: taskId
  });

  if (task) {
    const storageIds = [taskId, task.imageId, task.tabSetupDataId];
    let stage = 'prepare';

    try {
      let image = await sendLargeMessage({
        message: {
          id: 'storageRequest',
          asyncResponse: true,
          storageId: task.imageId
        },
        transferResponse: true
      });

      if (image) {
        if (task.search.assetType === 'image') {
          image = await prepareImageForUpload({image, engine});
        }

        if (canvasAccess) {
          await waitForCanvasAccess({engine});
        }

        stage = 'handoff';
        const handedOff = await searchFn({
          session: task.session,
          search: task.search,
          image,
          storageIds,
          beforeSubmit: task.panelAttempt && (() => browser.runtime.sendMessage({
            id: 'aiSearchSubmitting',
            engine,
            panelAttempt: task.panelAttempt
          }))
        });
        if (handedOff !== false) reportSearchHandoff(task.session.feedbackSubmissionId);
        if (task.panelAttempt) {
          await browser.runtime.sendMessage({
            id: 'aiSearchSubmitted',
            engine,
            panelAttempt: task.panelAttempt
          }).catch(() => {});
        }
      } else {
        await sendReceipt(storageIds);

        showEngineError({errorId: 'error_sessionExpiredEngine', engine, stage, panelAttempt: task.panelAttempt});
      }
    } catch (err) {
      await sendReceipt(storageIds);

      const params = {engine, stage, panelAttempt: task.panelAttempt};
      if (err.name === 'EngineError') {
        params.errorId = err.message;
        params.maxSize = err.maxSize;
        if (err.stage) params.stage = err.stage;
        if (err.message === 'error_engineSignIn') {
          params.stage = 'access';
          params.fromContextMenu = task.session.sessionOrigin === 'context';
        }
      } else {
        params.errorId = 'error_engine';
      }

      showEngineError(params);

      console.log(err.toString());
      throw err;
    }
  } else {
    showEngineError({errorId: 'error_sessionExpiredEngine', engine, stage: 'prepare'});
  }
}

async function searchGoogleImages({session, search, image} = {}) {
  const data = new FormData();
  data.append('encoded_image', image.imageBlob, image.imageFilename);
  data.append('image_url', '');
  data.append('sbisrc', chromeSbiSrc);

  const rsp = await fetch('https://www.google.com/searchbyimage/upload', {
    referrer: '',
    mode: 'cors',
    method: 'POST',
    body: data
  });

  let tabUrl;

  if (rsp.status === 200) {
    tabUrl = rsp.url;
  } else if (image.imageUrl) {
    // fall back to searching with image URL

    tabUrl =
      'https:www.google.com/searchbyimage?sbisrc=cr_1_5_2&image_url=' +
      encodeURIComponent(image.imageUrl);
  } else {
    throw new Error(`API response: ${rsp.status}, ${await rsp.text()}`);
  }

  if (!session.options.localGoogle) {
    tabUrl = tabUrl.replace(
      /(.*google\.)[a-zA-Z0-9_\-.]+(\/.*)/,
      '$1com$2&gws_rd=cr&gl=US'
    );
  }

  return tabUrl;
}

async function searchPinterest({image, bookmark} = {}) {
  const url = new URL('https://api.pinterest.com/v3/visual_search/extension/image/');
  url.searchParams.set('page_size', '50');
  if (bookmark) {
    url.searchParams.set('bookmark', bookmark);
  }

  const data = new FormData();
  data.append('image', image.imageBlob, image.imageFilename);
  data.append('x', '0');
  data.append('y', '0');
  data.append('w', '1');
  data.append('h', '1');
  data.append('base_scheme', 'https');

  const rsp = await fetch(url, {
    referrer: '',
    mode: 'cors',
    method: 'PUT',
    body: data
  });
  const response = await rsp.json();

  if (
    !rsp.ok ||
    response.status !== 'success' ||
    !Array.isArray(response.data)
  ) {
    throw new Error('search failed');
  }

  return {
    results: response.data.map(item => ({
      page: `https://pinterest.com/pin/${item.id}/`,
      image: item.image_large_url,
      text: item.description
    })),
    bookmark:
      typeof response.bookmark === 'string' && response.bookmark !== bookmark
        ? response.bookmark
        : ''
  };
}

class EngineError extends Error {
  constructor(errorId, {maxSize, stage} = {}) {
    super(errorId);
    this.name = 'EngineError';
    this.maxSize = maxSize;
    this.stage = stage;
  }
}

async function prepareImageForUpload({
  image,
  engine,
  target,
  newType = '',
  setBlob = true
} = {}) {
  const maxSize = getMaxImageUploadSize(engine, {target});

  if (maxSize) {
    if (image.imageSize > maxSize) {
      image = await convertProcessedImage(image, {newType, maxSize, setBlob});

      if (!image) {
        throw new EngineError('error_invalidImageSize', {maxSize});
      }
    } else {
      if (setBlob) {
        image.imageBlob = dataUrlToBlob(image.imageDataUrl);
      }
    }
  }

  return image;
}

async function waitForCanvasAccess({
  timeout = 120000,
  throwError = true,
  engine = ''
} = {}) {
  if (
    targetEnv === 'firefox' &&
    !(await isMobile()) &&
    (await getBrowserVersion()) >= 140
  ) {
    return new Promise(async (resolve, reject) => {
      const eventName = uuidv4();
      let showOverlay = false;

      const cleanup = function () {
        window.clearTimeout(timeoutId);

        document.removeEventListener(eventName, onEvent, {capture: true});

        if (showOverlay) {
          browser.runtime.sendMessage({
            id: 'cancelView',
            view: 'overlay',
            messageView: true
          });
        }
      };

      const onEvent = function (ev) {
        if (ev.detail) {
          cleanup();

          resolve();
        } else {
          showOverlay = true;

          browser.runtime.sendMessage({
            id: 'showOverlay',
            message: {
              overlayType: 'dialog',
              engine
            }
          });
        }
      };

      const timeoutId = window.setTimeout(function () {
        cleanup();

        if (throwError) {
          reject(new EngineError('error_noCanvasAccess'));
        } else {
          resolve();
        }
      }, timeout);

      document.addEventListener(eventName, onEvent, {capture: true});

      await executeScriptMainContext({
        func: 'waitForCanvasAccess',
        args: [eventName]
      });
    });
  }
}

export {
  getValidHostname,
  setFileInputData,
  unsetUserAgent,
  showEngineError,
  uploadCallback,
  sendReceipt,
  initSearch,
  searchGoogleImages,
  searchPinterest,
  EngineError,
  prepareImageForUpload,
  waitForCanvasAccess
};
