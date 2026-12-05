import storage from 'storage/storage';
import {validateUrl, getContentXHR} from 'utils/app';
import {runOnce} from 'utils/common';
import {reportSearchHandoff} from 'utils/feedback';
import {
  initSearch,
  prepareImageForUpload,
  sendReceipt,
  getValidHostname,
  uploadCallback
} from 'utils/engines';

const engine = 'yandex';

function showResults(xhr, submissionId) {
  const params = JSON.parse(xhr.responseText).blocks[0].params;
  if (!params.cbirId) throw new Error('Missing Yandex search result ID');

  const tabUrl = `https://${getValidHostname()}/images/search?cbir_id=${params.cbirId}&rpt=imageview&tabInt=1&url=${params.originalImageUrl}`;

  if (validateUrl(tabUrl)) {
    window.location.replace(tabUrl);
    reportSearchHandoff(submissionId);
  }
}

async function searchApi({image, storageIds, submissionId} = {}) {
  const url =
    `https://${getValidHostname()}/images/touch/search?rpt=imageview&format=json` +
    `&request={"blocks":[{"block":"cbir-uploader__get-cbir-id"}]}`;

  const data = new FormData();
  data.append('upfile', image.imageBlob);

  const xhr = getContentXHR();
  xhr.addEventListener('load', function () {
    sendReceipt(storageIds);

    uploadCallback(this, xhr => showResults(xhr, submissionId), engine);
  });
  xhr.open('POST', url);
  xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
  xhr.setRequestHeader(
    'Accept',
    'application/json, text/javascript, */*; q=0.01'
  );
  xhr.send(data);
}

async function search({session, search, image, storageIds} = {}) {
  if (
    document
      .querySelector('h1')
      ?.textContent.toLowerCase()
      .includes('is under construction')
  ) {
    // Yandex blocks some regions from accessing yandex.com, the service host
    // is changed to yandex.ru to restore access.

    const url = new URL(window.location.href);

    if (url.host === 'yandex.com') {
      await storage.set({yandexHost: 'yandex_ru'});

      url.host = 'yandex.ru';
      const tabUrl = url.href;

      window.location.replace(tabUrl);
    }

    return false;
  }

  if (search.assetType === 'image') {
    image = await prepareImageForUpload({
      image,
      engine,
      target: 'api'
    });

    await searchApi({image, storageIds, submissionId: session.feedbackSubmissionId});
    return false; // The upload callback confirms the results URL.
  } else {
    sendReceipt(storageIds);
  }
}

async function engineAccess() {
  if (window.location.pathname.startsWith('/showcaptcha')) {
    return false;
  }

  return true;
}

function init() {
  initSearch(search, engine, taskId, {engineAccess, documentVisible: true});
}

if (runOnce('search')) {
  init();
}
