import {
  sendLargeMessage,
  processLargeMessage,
  processMessageResponse,
  getAppTheme,
  addThemeListener
} from 'utils/app';
import {addCssClass, runOnce} from 'utils/common';
import {targetEnv} from 'utils/config';
import overlayStyles from './style.css?inline';

const contentStorage = {
  viewFrame: null,
  viewFrameId: 0,
  viewMessagePort: null,
  queuedMessage: null,
  captureRequestId: null
};

function addViewFrame() {
  const shadowHost = document.createElement('div');
  const shadowRoot = shadowHost.attachShadow({mode: 'closed'});

  const viewFrame = document.createElement('iframe');
  viewFrame.setAttribute('allow', 'web-share');
  viewFrame.classList.add('hidden');

  function attachView() {
    configTheme(viewFrame).catch(error => console.warn('Could not set the overlay theme', error));
    shadowRoot.appendChild(viewFrame);
  }

  if ('adoptedStyleSheets' in shadowRoot && typeof globalThis.CSSStyleSheet?.prototype.replaceSync === 'function') {
    // Load the bundled styles directly into the shadow root. Some sites refuse
    // the external stylesheet URL even where the extension can run scripts.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(overlayStyles);
    shadowRoot.adoptedStyleSheets = [sheet];
    attachView();
  } else {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = browser.runtime.getURL('/src/content/style.css');
    css.addEventListener('load', attachView, {once: true});
    shadowRoot.appendChild(css);
  }

  document.body.appendChild(shadowHost);

  contentStorage.viewFrame = viewFrame;
}

function showView(view) {
  const currentView = contentStorage.viewFrame.id;
  if (currentView !== view) {
    contentStorage.viewFrameId = 0;
    contentStorage.viewMessagePort = null;

    if (currentView) {
      window.setTimeout(function () {
        contentStorage.viewFrame.id = view;
      }, 100);

      browser.runtime.sendMessage({
        id: 'discardView',
        view: currentView
      });
    } else {
      contentStorage.viewFrame.id = view;
    }

    contentStorage.viewFrame.src = browser.runtime.getURL(
      `/src/${view}/index.html`
    );
  }

  contentStorage.viewFrame.classList.remove('hidden');
}

function hideView(view) {
  const captureRequestId = contentStorage.captureRequestId;
  window.setTimeout(function () {
    if (contentStorage.viewFrame.id === view &&
        (view !== 'capture' || captureRequestId === contentStorage.captureRequestId)) {
      contentStorage.viewFrame.classList.add('hidden');
      document.body.focus();
    }
  }, 300);
}

async function prepareCapture(captureRequestId) {
  const {viewFrame} = contentStorage;
  const isCurrentCapture = () => viewFrame.id === 'capture' &&
    captureRequestId === contentStorage.captureRequestId;
  if (!isCurrentCapture()) return false;

  if (contentStorage.queuedMessage?.session?.captureRequestId === captureRequestId) {
    contentStorage.queuedMessage = null;
  }
  viewFrame.classList.add('hidden');
  document.body.focus({preventScroll: true});

  // Give the page a render opportunity with the overlay hidden. A tab that
  // stops rendering must release the pending capture instead of hanging.
  return new Promise(resolve => {
    let frameId;
    const timeoutId = window.setTimeout(() => {
      window.cancelAnimationFrame(frameId);
      resolve(false);
    }, 1000);
    frameId = window.requestAnimationFrame(() => {
      frameId = window.requestAnimationFrame(() => {
        window.clearTimeout(timeoutId);
        resolve(isCurrentCapture() && viewFrame.classList.contains('hidden'));
      });
    });
  });
}

async function sendQueuedMessage() {
  const message = contentStorage.queuedMessage;
  if (message) {
    contentStorage.queuedMessage = null;

    await messageView(message);
  }
}

async function messageView(message) {
  if (contentStorage.viewFrameId) {
    if (targetEnv === 'safari') {
      const messageId = await browser.runtime.sendMessage({
        id: 'addStorageItem',
        data: message,
        params: {
          receipts: {expected: 1, received: 0},
          expiryTime: 1.0,
          area: 'memory'
        }
      });

      contentStorage.viewFrame.contentWindow.postMessage(messageId, {
        targetOrigin: browser.runtime.getURL('/')
      });
    } else {
      await browser.runtime.sendMessage({
        id: 'routeMessage',
        messageFrameId: contentStorage.viewFrameId,
        message
      });
    }
  } else if (contentStorage.viewMessagePort) {
    await sendLargeMessage({
      target: 'port',
      messagePort: contentStorage.viewMessagePort,
      message
    });
  } else {
    contentStorage.queuedMessage = message;
  }
}

async function processMessage(request, sender) {
  if (request.id === 'openView') {
    contentStorage.captureRequestId = request.session?.captureRequestId;
    showView(request.view);
    await messageView(request);
  } else if (request.id === 'prepareCapture') {
    return prepareCapture(request.captureRequestId);
  } else if (request.id === 'closeView') {
    if (request.view === 'capture' && request.captureRequestId) {
      if (request.captureRequestId !== contentStorage.captureRequestId) return;
      contentStorage.viewFrame.classList.add('hidden');
      if (contentStorage.queuedMessage?.session?.captureRequestId === request.captureRequestId) {
        contentStorage.queuedMessage = null;
      }
      if (request.messageView && (contentStorage.viewFrameId || contentStorage.viewMessagePort)) {
        await messageView({id: request.id, captureRequestId: request.captureRequestId});
      }
      document.body.focus({preventScroll: true});
      return;
    }
    if (request.messageView) {
      await messageView({id: request.id, captureRequestId: request.captureRequestId});
    }
    hideView(request.view);
  } else if (request.id === 'messageView') {
    const message = request.message;
    if (request.flattenMessage) {
      delete request.id;
      delete request.message;
      delete request.flattenMessage;
      Object.assign(message, request);
    }
    await messageView(message);
  } else if (request.id === 'saveFrameId') {
    contentStorage.viewFrameId = request.senderFrameId;
    await sendQueuedMessage();
  }
}

function onMessage(request, sender, sendResponse) {
  const response = processLargeMessage({
    request,
    sender,
    requestHandler: processMessage
  });

  return processMessageResponse(response, sendResponse);
}

function onConnect(messagePort) {
  if (messagePort.name === 'view') {
    contentStorage.viewMessagePort = messagePort;
    sendQueuedMessage();
  }
}

async function configTheme(viewFrame) {
  // Opaque background may be flashed when an iframe is added to the DOM
  viewFrame.classList.add('fade-in');

  async function setTheme() {
    const theme = await getAppTheme();

    addCssClass(viewFrame, `theme-${theme}`, {
      replaceClass: `theme-${theme === 'light' ? 'dark' : 'light'}`
    });
  }

  addThemeListener(setTheme);

  await setTheme();
}

function main() {
  addViewFrame();

  browser.runtime.onMessage.addListener(onMessage);
  if (!['firefox', 'safari'].includes(targetEnv)) {
    browser.runtime.onConnect.addListener(onConnect);
  }
}

if (runOnce('contentModule')) {
  main();
}
