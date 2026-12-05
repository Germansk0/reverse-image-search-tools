import {
  convertProcessedImage,
  dataToImage,
  fetchImageFromBackgroundScript,
  processImage,
  validateUrl
} from 'utils/app';
import {findNode, runOnce, sleep} from 'utils/common';
import {
  EngineError,
  initSearch,
  prepareImageForUpload,
  sendReceipt,
  setFileInputData
} from 'utils/engines';

import {isAiChatDestination} from 'utils/aiProviders';
import {prompt} from './ai/prompt';
import {clearDraftAttachments, singleDraftAttachment} from './ai/draft';

const engine = 'chatgpt';
const normalizedPrompt = prompt.replace(/\s+/g, ' ');

const guestEditorSelector = 'form textarea[data-mobile-composer-prompt]';
const editorSelector =
  guestEditorSelector +
  ', form [data-composer-markdown][contenteditable="true"], form #prompt-textarea[contenteditable="true"], form textarea#prompt-textarea';
const desktopFileSelector =
  'input[type="file"][multiple]:not([accept]):not([capture]):enabled';
const photoFileSelector =
  'input[type="file"][accept*="image"]:not([capture]):enabled';
const fileSelector = desktopFileSelector + ', ' + photoFileSelector;
const searchPillSelector =
  '[data-system-hint-type="search"][contenteditable="false"]';
const sendSelector = 'button[data-testid="send-button"], button[type="submit"]';
const attachmentSelector =
  '.composer-attachment-surface[role="button"], [data-testid^="attachment-"], img[alt]';
const guestPreviewSelector = 'img[data-composer-image-attachment-preview]';
const removeAttachmentSelector =
  'button[data-testid="remove-attachment-button"], button[data-composer-remove-attachment], button[aria-label^="Remove file " i], button[aria-label^="Remove attachment " i], :is(.composer-attachment-surface, [data-testid^="attachment-"]) button[aria-label^="Remove" i]';
const responseSelector =
  '[data-conversation-transcript] [data-message-role="assistant"]:not([data-conversation-recovery]), [data-conversation-role="assistant"], [data-chatgpt-assistant-response], [data-message-author-role="assistant"], [data-turn="assistant"], [data-testid="stop-button"], button[aria-label="Stop"]';
const progressSelector = '[role="progressbar"], progress, [aria-busy="true"]';

function newChat() {
  return (
    window === window.top &&
    isAiChatDestination(engine, location.href)
  );
}

function composerText(editor) {
  const content = editor.value ?? editor.innerText;
  // Read rendered line breaks and exclude the inline Web search chip.
  const pill = editor.querySelector(searchPillSelector);
  return (pill?.innerText ? content.replace(pill.innerText, '') : content)
    .trim().replace(/\s+/g, ' ');
}

function replacePrompt(editor) {
  const text = composerText(editor);
  if (text === normalizedPrompt) return;

  editor.focus();
  if (editor.matches(guestEditorSelector)) {
    editor.value = prompt;
    editor.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      inputType: 'insertText',
      data: prompt
    }));
    return;
  }

  if (editor.isContentEditable) {
    const selection = document.getSelection();
    selection.selectAllChildren(editor);
    if (!text) selection.collapseToEnd();
  } else {
    editor.select();
  }
  if (!document.execCommand('insertText', false, prompt))
    throw new EngineError('error_engine');
}

async function uploadImage(assetType, image) {
  if (assetType === 'url') {
    const blob =
      validateUrl(image.imageUrl) &&
      (await fetchImageFromBackgroundScript(image.imageUrl));
    const file = blob && (await dataToImage({blob}));
    image = file && (await processImage(file));
    if (!image) throw new EngineError('error_engine');
  }

  // Normalize unsupported formats, including animated GIFs from direct links.
  if (!['image/png', 'image/jpeg'].includes(image.imageType)) {
    image = await convertProcessedImage(image, {
      newType: 'image/png',
      setBlob: true
    });
    if (!image) throw new EngineError('error_engine');
  }
  if (!image.imageBlob) image = await prepareImageForUpload({image, engine});
  if (image.imageBlob.size > 20 * 1024 * 1024) {
    throw new EngineError('error_invalidImageSize', {
      maxSize: 20 * 1024 * 1024
    });
  }
  const suffix = image.imageBlob.type === 'image/jpeg' ? 'jpg' : 'png';
  return {...image, imageFilename: `image-${crypto.randomUUID()}.${suffix}`};
}

// The site also offers web search in the composer menu. The explicit prompt
// works on layouts where the tool is unavailable or has a different label.
async function selectWebSearch(form, checkComposer) {
  const trigger = form.querySelector(
    '[data-composer-navigation-target="add-context"], [data-testid="composer-plus-btn"]'
  );
  if (!trigger || trigger.disabled || form.querySelector(searchPillSelector))
    return;
  trigger.click();
  const selector =
    'button[data-list-navigation-item], [role="menuitem"], [data-testid="web-search"]';
  await findNode(selector, {timeout: 2000, throwError: false});
  checkComposer();
  const names =
    /^(web search|search the web|wyszukiwanie w (?:sieci|internecie)|recherche (?:sur le )?web|buscar en (?:la )?web|búsqueda (?:en la )?web|websuche|im web suchen|pesquisar na web|cerca sul web|ウェブ検索|网页搜索|網頁搜尋)$/iu;
  const item = Array.from(document.querySelectorAll(selector)).find(
    row =>
      row.checkVisibility() &&
      (row.dataset.testid === 'web-search' ||
        Array.from(row.querySelectorAll('span'), span =>
          span.textContent.trim()
        ).some(label => names.test(label)) ||
        names.test(row.textContent.trim()))
  );
  if (item) item.click();
  else if (trigger.getAttribute('aria-expanded') === 'true') trigger.click();
}

// The guest composer exposes its photo input through Add photos. Its other
// inputs include a camera and a separate, account-only Add files action.
async function guestPhotoInput(form, checkComposer) {
  await findNode('html[data-octane-home-behavior-ready]', {
    timeout: 30000,
    observerOptions: {
      attributes: true,
      attributeFilter: ['data-octane-home-behavior-ready']
    }
  });
  checkComposer();
  const menu = form.querySelector(
    'button[data-octane-native-image-menu-trigger]'
  );
  if (!menu || menu.matches(':disabled, [aria-disabled="true"]'))
    throw new EngineError('error_engineSignIn');
  menu.click();
  const photoAction = Array.from(
    form.querySelectorAll(
      'button[data-octane-native-image-picker-input-id]:not([data-octane-native-image-picker-source="camera"]):not([data-octane-composer-auth-tool])'
    )
  ).find(
    button =>
      button.checkVisibility() &&
      !button.matches(':disabled, [aria-disabled="true"]')
  );
  const input =
    photoAction &&
    document.getElementById(
      photoAction.getAttribute('data-octane-native-image-picker-input-id')
    );
  if (
    !input ||
    input.form !== form ||
    input.type !== 'file' ||
    input.disabled
  ) {
    menu.click();
    throw new EngineError('error_engineSignIn');
  }
  const webSearch = form.querySelector('button[data-octane-web-search-toggle]');
  if (
    webSearch?.checkVisibility() &&
    !webSearch.disabled &&
    webSearch.getAttribute('aria-pressed') !== 'true'
  ) {
    webSearch.click();
  }
  if (photoAction.checkVisibility()) menu.click();
  return input;
}

async function search({search, image, storageIds}) {
  // The worker has claimed this document. Release its image and setup data.
  await sendReceipt(storageIds);
  const prepared = await uploadImage(search.assetType, image);
  const editor = await findNode(editorSelector, {
    timeout: 30000,
    throwError: false
  });
  const login = document.querySelector(
    '[data-testid="login-button"], a[href*="/auth/login"]'
  );
  if (
    !editor ||
    (login &&
      !editor.matches(guestEditorSelector) &&
      !editor.closest('form').querySelector(fileSelector))
  ) {
    throw new EngineError(login ? 'error_engineSignIn' : 'error_engine');
  }
  const form = editor.closest('form');
  const guest = editor.matches(guestEditorSelector);
  const previews = guest ? guestPreviewSelector : attachmentSelector;

  function checkComposer() {
    if (!newChat() || !editor.isConnected || editor.closest('form') !== form) {
      throw new EngineError('error_engine');
    }
  }

  checkComposer();
  let input;
  if (guest) {
    input = await guestPhotoInput(form, checkComposer);
  } else {
    // Replace any desktop draft before adding the optional Web search chip.
    if (composerText(editor)) replacePrompt(editor);
    await selectWebSearch(form, checkComposer);
    await findNode(fileSelector, {rootNode: form, timeout: 10000});
  }
  checkComposer();
  await clearDraftAttachments(form, previews, removeAttachmentSelector, checkComposer);
  if (guest) {
    if (!input.isConnected) input = document.getElementById(input.id);
    if (input?.form !== form) throw new EngineError('error_engine');
  } else {
    input = form.querySelector(desktopFileSelector) || form.querySelector(photoFileSelector);
  }
  if (!input?.isConnected || input.disabled)
    throw new EngineError('error_engine');
  await setFileInputData(fileSelector, input, prepared);
  checkComposer();
  if (guest) input.dispatchEvent(new Event('input', {bubbles: true}));
  input.dispatchEvent(new Event('change', {bubbles: true}));
  replacePrompt(editor);

  const deadline = Date.now() + 90000;
  let stage = 'upload';
  while (Date.now() < deadline) {
    checkComposer();
    const card = singleDraftAttachment(form, previews);
    const preview = card && [card, ...card.querySelectorAll(previews)].find(
      item =>
        item.getAttribute('alt') === prepared.imageFilename ||
        item.getAttribute('aria-label') === prepared.imageFilename
    );
    const uploading = Array.from(form.querySelectorAll(progressSelector)).some(node =>
      node.checkVisibility()
    );
    if (preview && !uploading) stage = 'submit';
    if (preview && !uploading && composerText(editor) !== normalizedPrompt) {
      // Discard edits made during upload and let the composer process the replacement.
      replacePrompt(editor);
      await Promise.resolve();
      if (composerText(editor) !== normalizedPrompt) await sleep(200);
      continue;
    }
    const send = Array.from(form.querySelectorAll(sendSelector)).find(
      button => button.checkVisibility()
    );
    if (
      preview && !uploading && send && !send.disabled &&
      send.getAttribute('aria-disabled') !== 'true' &&
      composerText(editor) === normalizedPrompt
    ) {
      send.click();
      // Confirm the transition away from the draft. Never resend if the
      // website accepted the click but its acknowledgment was lost.
      const sentDeadline = Date.now() + 30000;
      while (Date.now() < sentDeadline) {
        if (
          (document.querySelector(responseSelector) ||
            (guest &&
              send.dataset.stopLabel &&
              send.getAttribute('aria-label') === send.dataset.stopLabel)) &&
          (!editor.isConnected || !composerText(editor))
        )
          return;
        await sleep(200);
      }
      break;
    }
    await sleep(200);
  }
  throw new EngineError('error_engine', {stage});
}

if (runOnce('search')) {
  initSearch(search, engine, taskId, {
    documentLoad: 'dom',
    engineAccess: () => newChat() || 'error_engineSignIn'
  }).catch(() => {}); // initSearch reports provider errors through the standard notification.
}
